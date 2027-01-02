// core/market.js — Market: one square where everybody both needs and offers.
//   /market/g<cell>/<id>              an intent with a place; cell = geohash-4 (~40 km); a route is
//                                     filed in every cell it passes, so people along the way see it
//   /market/~/<id>                    an intent with no place (remote work, an LLM API, advice)
//   /market/~<word>/<id>              the same placeless intent, filed under its most telling words
//   /market/<shard>/<id>/<bid>        an answer to it: a bid on an ask, an order on an offer
//   /market/<shard>/<id>/.r/<pub>     one person's touch on it: accept · done · rating
//   profile/<me>/shop/<section>       my menu; a section fenced by a tag law is a hidden menu
//   profile/<me>/to/<peer>/deal/<id>  the private side of a deal: exact address, steps, chat
// <id> = <ts14>-<pub12>-<rand4>: time-ordered, names its author, so nobody files under my name.
// There is no category list. Words (any script), places, routes, time windows and each side's own
// price with its own give are compared as they are; what deals accepted on this device taught it
// bends the next match. A node holds the whole square, or — in focus — only the cells and words of
// its own life, which is how one square can carry millions of moving, half-junk intents.
// Changes leave as one batched event: k.emit("market", { changes: [{ t, key }] }),
// t = post · gone · bid · touch · deal.
(function __lt_core_market(){
  const ROOT = ["market"];
  const ID_RE = /^\d{14}-[0-9a-f]{12}-[0-9a-z]{4}$/;
  const PUB_RE = /^[0-9a-f]{64}$/;
  const TOUCH = ".r";
  const SHOP = "shop";
  const DEAL = "deal";
  const MSG = "m";
  const PLACELESS = "~";
  const CELL_P = 4;
  const CELL_LAT = 0.17578, CELL_LNG = 0.35156;
  const SIDES = new Set(["ask", "offer"]);
  const PER = new Set(["once", "km", "hour", "day", "item", "seat"]);
  const STEPS = ["accepted", "underway", "delivered", "done"];
  const DEFAULT_LAW = "E:900:D:O:friend";
  const DEAL_TAG = "deal";
  const LIVE_FREQ = 15;
  const TTL = { ask: 3 * 86400000, offer: 30 * 86400000 };
  const TTL_MAX = 365 * 86400000;
  const HALF_LIFE = { ask: 24 * 3.6e6, offer: 7 * 24 * 3.6e6 };
  const STORE_W = 2;
  const RADIUS = { ask: 3, offer: 8 };
  const DETOUR = 3;
  const FLEX = 0.15;
  const NEAR_GAP = 0.3;
  const INDEX_MAX = 20000;
  const PER_AUTHOR = 40;
  const WORD_SHARDS = 3;
  const ROUTE_CELLS = 10;
  const ROLE_MAX = 4;
  const TITLE_MAX = 120;
  const TEXT_MAX = 2000;
  const MENU_BYTES = 96000;
  const THUMB_MAX = 24000;
  const PHOTO_MAX = 6;
  const AXES_MAX = 4;
  const VALUES_MAX = 24;
  const SKU_MAX = 300;
  const TIER_MAX = 8;
  const QTY_MAX = 1e6;
  const CONDS = new Set(["new", "used", "refurb"]);
  const KINDS = new Set(["goods", "work"]);
  const VIS = new Set(["public", "circle", "people"]);
  const CHAIN_MAX = 6;
  const ORDERS = "orders";
  const ORDERS_LAW = ["E:60:D:O:staff", "E:60:D:O:manager"];
  const ASSOC_MAX = 3000;
  const SIM_MIN = 0.06;
  const SWEEP_MS = 10 * 60000;
  const DROP_AFTER_MS = 86400000;
  const FLUSH_MS = 250;
  const WAIT_MS = 2500;
  const NEED_MS = 120000;

  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const keyOf = (segs) => segs.join("\n");
  const str = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n || 200);
  const para = (v, n) => String(v == null ? "" : v).replace(/\r/g, "").trim().slice(0, n);
  const isId = (seg) => ID_RE.test(String(seg || ""));
  const authorPrefix = (seg) => String(seg).split("-")[1] || "";
  const idTs = (seg) => Number(String(seg).slice(0, 14)) || 0;
  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };
  function num(v, lo, hi) {
    if (v === "" || v == null) return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null;
  }
  function segOf(v) {
    return String(v || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  }
  function rid() { return Math.random().toString(36).slice(2, 8); }
  function thumbOf(v) {
    const t = String(v || "");
    return t.length <= THUMB_MAX && /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(t) ? t : "";
  }

  // ---- place --------------------------------------------------------------------------------
  const B32 = "0123456789bcdefghjkmnpqrstuvwxyz";
  function geohash(lat, lng, p) {
    const la = [-90, 90], ln = [-180, 180];
    let h = "", bit = 0, ch = 0, even = true;
    while (h.length < p) {
      const r = even ? ln : la;
      const v = even ? lng : lat;
      const mid = (r[0] + r[1]) / 2;
      if (v >= mid) { ch = (ch << 1) | 1; r[0] = mid; } else { ch <<= 1; r[1] = mid; }
      even = !even;
      if (++bit === 5) { h += B32[ch]; bit = 0; ch = 0; }
    }
    return h;
  }
  const off = (g) => g.x != null || (g.space && g.space !== "earth");
  const cellOf = (g) => (off(g) ? PLACELESS + "at-" + g.space : "g" + geohash(g.lat, g.lng, CELL_P)); // off the Earth one shard per frame
  function nearCells(g) {
    if (off(g)) return [cellOf(g)];
    const out = new Set();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      out.add(cellOf({ lat: Math.max(-89.9, Math.min(89.9, g.lat + dy * CELL_LAT)), lng: ((g.lng + dx * CELL_LNG + 540) % 360) - 180 }));
    }
    return [...out];
  }
  function km(a, b) {
    if (off(a) || off(b) || a.alt || b.alt) { const d = LT.Place.distKm(a, b); return d == null ? 1e12 : d; }
    const R = 6371, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  /** Distance from p to the segment a→b, and how far along it (0 at a, 1 at b). */
  function toSegment(p, a, b) {
    if (off(p) || off(a) || off(b)) { const d = km(p, a), e = km(p, b); return { d: Math.min(d, e), t: d <= e ? 0 : 1 }; }
    const c = Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
    const X = (g) => (g.lng - a.lng) * 111.32 * c, Y = (g) => (g.lat - a.lat) * 110.57;
    const bx = X(b), by = Y(b), px = X(p), py = Y(p);
    const L = bx * bx + by * by;
    const t = L ? Math.max(0, Math.min(1, (px * bx + py * by) / L)) : 0;
    return { d: Math.hypot(px - t * bx, py - t * by), t: L ? (px * bx + py * by) / L : 0 };
  }
  function routeCells(rt) {
    if (off(rt.a) || off(rt.b)) return [...new Set([cellOf(rt.a), cellOf(rt.b)])];
    const out = [cellOf(rt.a)];
    const n = Math.min(ROUTE_CELLS, Math.ceil(km(rt.a, rt.b) / 15));
    for (let i = 1; i < n; i++) {
      const c = cellOf({ lat: rt.a.lat + (rt.b.lat - rt.a.lat) * i / n, lng: rt.a.lng + (rt.b.lng - rt.a.lng) * i / n });
      if (!out.includes(c)) out.push(c);
    }
    const end = cellOf(rt.b);
    if (!out.includes(end)) out.push(end);
    return out;
  }
  /** Public places are blurred to ~100 m for asks; a shop wants to be found where it is. */
  function geoOf(v, blur) {
    const g = obj(v);
    if (g.x != null && g.space) { const p = LT.Place.geo(g); return p; }
    const lat = Number(g.lat), lng = Number(g.lng);
    if (g.lat == null || g.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    const dp = blur ? 3 : 5;
    const out = { lat: +lat.toFixed(dp), lng: +lng.toFixed(dp) };
    if (g.alt != null && g.alt !== "" && Number.isFinite(Number(g.alt))) out.alt = +Number(g.alt).toFixed(1);
    if (g.space && g.space !== "earth") out.space = str(g.space, 32);
    const label = str(g.label, 120);
    if (label) out.label = label;
    const city = str(g.city, 80);
    if (city) out.city = city;
    return out;
  }

  // ---- words --------------------------------------------------------------------------------
  const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  const RUN = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]+|[\p{L}\p{N}]+/gu;
  const STOP = new Set(("a an and are as at be by can for from get have i in is it me my need of on or our please some " +
    "that the this to want we will with you your any anyone someone who would like").split(" "));
  // Particles and fillers cut a CJK run apart before it is read in pairs and triples.
  const CJK_STOP = new RegExp(["需要", "想要", "可以", "幫我", "帮我", "有人", "我想", "我要", "請問", "请问", "這個", "这个", "那個", "那个",
    "我們", "我们", "你們", "你们", "什麼", "什么", "怎麼", "怎么", "一個", "一个", "的", "了", "嗎", "吗", "呢", "吧", "啊", "我", "你", "他", "她", "請", "请"].join("|"), "g");
  function stem(w) {
    if (w.length <= 4 || /\d/.test(w)) return w;
    if (w.endsWith("ies")) return w.slice(0, -3) + "y";
    if (w.endsWith("ing") && w.length > 6) return w.slice(0, -3);
    if (w.endsWith("ed") && w.length > 5) return w.slice(0, -2);
    if (w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
    return w;
  }
  function tokens(t) {
    const out = [];
    for (const whole of String(t || "").normalize("NFKC").toLowerCase().match(RUN) || []) {
      if (!CJK.test(whole[0])) { if (whole.length >= 2 && !STOP.has(whole)) out.push(stem(whole)); continue; }
      for (const run of whole.replace(CJK_STOP, " ").split(" ")) {
        if (!run) continue;
        if (run.length === 1) { out.push(run); continue; }
        for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
        for (let i = 0; i + 2 < run.length && i < 24; i++) out.push(run.slice(i, i + 3));
      }
    }
    return out;
  }
  function addTo(v, list, w) { for (const t of list) v.set(t, (v.get(t) || 0) + w); }
  /** What an intent is about, as weighted words. Roles ride as "@role" so a chosen role matches exactly. */
  function vecOf(b) {
    const v = new Map();
    addTo(v, tokens(b.title), 2);
    addTo(v, tokens(b.text), 1);
    addTo(v, (b.words || []).flatMap(tokens), 2);
    addTo(v, tokens([b.cat, b.brand].join(" ")), 2);
    if (b.role) v.set("@" + b.role, (v.get("@" + b.role) || 0) + 3);
    for (const r of b.roles || []) { addTo(v, tokens(r.need), 1); v.set("@" + r.role, (v.get("@" + r.role) || 0) + 1); }
    if (b.menu) addTo(v, b.menu.flatMap((s) => [s.title, ...s.items.map((i) => i.name)]).slice(0, 80).flatMap(tokens), 0.5);
    if (b.route) addTo(v, tokens([b.route.a.label, b.route.b.label].join(" ")), 0.5);
    else if (b.at) addTo(v, tokens(b.at.label), 0.5);
    if (v.size > 60) return new Map([...v].sort((x, y) => y[1] - x[1]).slice(0, 60));
    return v;
  }
  function textKey(b) { return tokens(b.title + " " + b.text).slice(0, 24).join("|"); }

  // ---- shape --------------------------------------------------------------------------------
  function priceOf(v) {
    const p = obj(v);
    const amt = num(p.amt, 0, 1e12);
    if (amt == null) return null;
    const out = {
      amt: +amt.toFixed(2), cur: str(p.cur || "HKD", 8).toUpperCase() || "HKD",
      per: PER.has(p.per) ? p.per : "once", flex: num(p.flex == null ? FLEX : p.flex, 0, 1),
    };
    const base = num(p.base, 0, 1e12), min = num(p.min, 0, 1e12);
    if (base && out.per !== "once") out.base = +base.toFixed(2);
    if (min) out.min = +min.toFixed(2);
    return out;
  }
  function whenOf(v) {
    const w = obj(v);
    const from = Number(w.from) || 0, to = Number(w.to) || 0;
    if (!from && !to) return null;
    const a = from || to;
    return { from: a, to: Math.max(a, to || from) };
  }
  function rolesOf(v) {
    return (Array.isArray(v) ? v : []).slice(0, ROLE_MAX).map((r) => {
      const x = obj(r);
      const role = str(x.role, 24).toLowerCase();
      const need = str(x.need, 200);
      if (!role && !need) return null;
      const out = { role: role || "do", need };
      const share = num(x.share, 0, 1);
      if (share != null) out.share = share;
      if (x.from === "prev") out.from = "prev";
      if (x.to === "me") out.to = "me";
      return out;
    }).filter(Boolean);
  }
  function optsOf(list, depth) {
    return (Array.isArray(list) ? list : []).slice(0, 40).map((o) => {
      const x = obj(o);
      const out = { id: segOf(x.id) || rid(), label: str(x.label, 80) };
      const d = num(x.delta, -1e9, 1e9);
      if (d) out.delta = +d.toFixed(2);
      const img = thumbOf(x.img);
      if (img) out.img = img;
      for (const f of ["requires", "excludes"]) {
        const l = (Array.isArray(x[f]) ? x[f] : []).map(segOf).filter(Boolean).slice(0, 12);
        if (l.length) out[f] = l;
      }
      if (depth < 3 && Array.isArray(x.groups) && x.groups.length) out.groups = groupsOf(x.groups, depth + 1);
      return out;
    }).filter((o) => o.label);
  }
  function groupsOf(list, depth) {
    return (Array.isArray(list) ? list : []).slice(0, 24).map((g) => {
      const x = obj(g);
      const opts = optsOf(x.opts, depth || 1);
      if (!opts.length) return null;
      const min = Math.max(0, Math.min(opts.length, Math.round(Number(x.min) || 0)));
      const max = Math.max(min, Math.min(opts.length, Math.round(Number(x.max) || 1)));
      return { id: segOf(x.id) || rid(), label: str(x.label, 80), min, max, opts };
    }).filter(Boolean);
  }
  /** A SKU is named by its axis values, so editing axes keeps every unchanged combination's row. */
  function skuId(axes, opts) { return axes.map((a) => opts[a.name]).join(" / "); }
  /**
   * What makes a thing goods: variant axes and the SKUs they span (each with its own price, stock
   * and code), unit price by quantity, a minimum order and a lead time — the same on a listing and
   * on a catalog item.
   */
  function goodsOf(x) {
    const out = {};
    const axes = (Array.isArray(x.axes) ? x.axes : []).slice(0, AXES_MAX).map((a) => {
      const y = obj(a);
      const name = str(y.name, 40);
      const values = [...new Set((Array.isArray(y.values) ? y.values : []).map((v) => str(v, 40)).filter(Boolean))].slice(0, VALUES_MAX);
      return name && values.length ? { name, values } : null;
    }).filter((a, i, all) => a && all.findIndex((b) => b && b.name === a.name) === i);
    if (axes.length) out.axes = axes;
    const skus = [];
    const seen = new Set();
    for (const s of axes.length && Array.isArray(x.skus) ? x.skus.slice(0, SKU_MAX) : []) {
      const y = obj(s), opts = {};
      for (const a of axes) { const v = str(obj(y.opts)[a.name], 40); if (a.values.includes(v)) opts[a.name] = v; }
      if (Object.keys(opts).length !== axes.length) continue;
      const row = { id: skuId(axes, opts), opts };
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const price = num(y.price, 0, 1e12), stock = num(y.stock, 0, 1e9), code = str(y.code, 40);
      if (price != null) row.price = +price.toFixed(2);
      if (stock != null) row.stock = Math.floor(stock);
      if (code) row.code = code;
      if (y.off) row.off = true;
      skus.push(row);
    }
    if (skus.length) out.skus = skus;
    const stock = num(x.stock, 0, 1e9);
    if (stock != null && !skus.length) out.stock = Math.floor(stock);
    const tiers = (Array.isArray(x.tiers) ? x.tiers : []).map((t) => ({ min: Math.round(num(obj(t).min, 2, QTY_MAX) || 0), price: num(obj(t).price, 0, 1e12) }))
      .filter((t) => t.min >= 2 && t.price != null).sort((a, b) => a.min - b.min)
      .filter((t, i, all) => !i || all[i - 1].min !== t.min).slice(0, TIER_MAX).map((t) => ({ min: t.min, price: +t.price.toFixed(2) }));
    if (tiers.length) out.tiers = tiers;
    const moq = Math.round(num(x.moq, 1, QTY_MAX) || 1), lead = num(x.lead, 0, 3650), unit = str(x.unit, 16);
    if (moq > 1) out.moq = moq;
    if (lead) out.lead = lead;
    if (unit) out.unit = unit;
    return out;
  }
  function itemOf(v) {
    const x = obj(v);
    const name = str(x.name, 100);
    if (!name) return null;
    const out = Object.assign({ id: segOf(x.id) || rid(), name }, goodsOf(x));
    const desc = str(x.desc, 400);
    if (desc) out.desc = desc;
    const price = num(x.price, 0, 1e12);
    if (price != null) out.price = +price.toFixed(2);
    if (x.quote) out.quote = true;
    const img = thumbOf(x.img);
    if (img) out.img = img;
    if (x.off) out.off = true;
    const groups = groupsOf(x.groups, 1);
    if (groups.length) out.groups = groups;
    return out;
  }
  function sectionOf(v) {
    const x = obj(v);
    const id = segOf(x.id) || rid();
    return {
      id, title: str(x.title, 80) || "Menu", note: str(x.note, 300),
      gate: str(x.gate, 40).replace(/\s+/g, "-"), cur: str(x.cur || "HKD", 8).toUpperCase(),
      items: (Array.isArray(x.items) ? x.items : []).slice(0, 200).map(itemOf).filter(Boolean),
    };
  }
  function menuOf(v) {
    const out = [];
    let size = 0;
    for (const s of (Array.isArray(v) ? v : []).slice(0, 20)) {
      const sec = sectionOf(s);
      if (sec.gate) continue;
      size += JSON.stringify(sec).length;
      if (size > MENU_BYTES) break;
      out.push(sec);
    }
    return out.length ? out : null;
  }
  /** One intent body. strict = a post being written (throws); lenient = one read off the wire. */
  function intentOf(o, strict) {
    const fail = (m) => { if (strict) throw new Error(m); return null; };
    const side = SIDES.has(o.side) ? o.side : fail("side: ask | offer");
    if (!side) return null;
    const title = str(o.title, TITLE_MAX);
    const textBody = para(o.text, TEXT_MAX);
    if (!title && !textBody && !(o.cart && o.cart.length)) return fail("say what you need or offer");
    const b = { v: 1, side, from: str(o.from, 80), ts: Number(o.ts) || Date.now(), title, text: textBody };
    const ttl = num(o.ttl, 60000, TTL_MAX);
    b.exp = Number(o.exp) > 0 ? Math.min(Number(o.exp), b.ts + TTL_MAX) : b.ts + (ttl || TTL[side]);
    const role = str(o.role, 24).toLowerCase();
    if (role) b.role = role;
    const roles = rolesOf(o.roles);
    if (roles.length && side === "ask") b.roles = roles;
    const needs = (Array.isArray(o.needs) ? o.needs : []).map((x) => str(x, 24).toLowerCase()).filter(Boolean).slice(0, 4);
    if (needs.length && side === "offer") b.needs = needs;
    const rt = obj(o.route);
    const a = geoOf(rt.a, side === "ask"), z = geoOf(rt.b, side === "ask");
    if (a && z) {
      b.route = { a, b: z };
      const det = num(rt.detour, 0.1, 200);
      if (det != null) b.route.detour = det;
    } else {
      const at = geoOf(o.at, side === "ask");
      if (at) b.at = at;
    }
    const r = num(o.r, 0.1, 20000);
    if (r != null && (b.at || b.route)) b.r = r;
    if (!b.at && !b.route) b.remote = o.remote !== false;
    const when = whenOf(o.when);
    if (when) b.when = when;
    const price = priceOf(o.price);
    if (price) b.price = price;
    const qty = num(o.qty, 1, 1e6);
    if (qty != null && qty !== 1) b.qty = qty;
    const cap = num(o.cap, 0, 1e6);
    if (cap) b.cap = cap;
    const words = (Array.isArray(o.words) ? o.words : []).map((w) => str(w, 32)).filter(Boolean).slice(0, 12);
    if (words.length) b.words = words;
    const media = (Array.isArray(o.media) ? o.media : []).map((m) => thumbOf(obj(m).thumb || m)).filter(Boolean).slice(0, 4);
    if (media.length) b.media = media;
    const photos = (Array.isArray(o.photos) ? o.photos : []).map(thumbOf).filter(Boolean).slice(0, PHOTO_MAX);
    if (photos.length) b.photos = photos;
    if (CONDS.has(o.cond)) b.cond = o.cond;
    for (const f of ["brand", "cat"]) { const v = str(o[f], 40); if (v) b[f] = v; }
    if (side === "offer") Object.assign(b, goodsOf(o));
    if (side === "offer" && o.menu) {
      const m = menuOf(o.menu);
      if (m) b.menu = m;
    }
    b.kind = KINDS.has(o.kind) ? o.kind
      : ["menu", "skus", "axes", "stock", "tiers", "cond", "photos"].some((f) => b[f] != null) ? "goods" : "work";
    const re = toSegs(o.re);
    if (re.length >= 3 && re[0] === ROOT[0] && isId(re[2])) b.re = re.slice(0, re.length >= 4 && isId(re[3]) ? 4 : 3);
    const leg = str(o.leg, 24).toLowerCase();
    if (leg && b.re) b.leg = leg;
    if (b.leg && o.code) b.code = true;
    const offer = toSegs(o.offer);
    if (offer.length === 3 && offer[0] === ROOT[0] && isId(offer[2])) b.offer = offer;
    if (Array.isArray(o.cart)) {
      b.cart = o.cart.slice(0, 100).map((row) => {
        const x = obj(row);
        const out = {
          section: segOf(x.section), item: segOf(x.item), qty: Math.max(1, Math.min(QTY_MAX, Math.round(Number(x.qty) || 1))),
          picks: (Array.isArray(x.picks) ? x.picks : []).map((p) => String(p).slice(0, 200)).slice(0, 60),
        };
        const sku = str(x.sku, 200);
        if (sku) out.sku = sku;
        return out;
      }).filter((x) => x.section && x.item);
    }
    const fee = num(o.fee, 0, 1e9);
    if (fee) b.fee = +fee.toFixed(2);
    const eta = num(o.eta, 0, 1e5);
    if (eta) b.eta = eta;
    if (Array.isArray(o.shards)) b.shards = o.shards.map((x) => String(x).slice(0, 40)).filter((x) => x && !x.includes("\n")).slice(0, 16);
    // Work tasks only. Goods stay a listing; a delegation parent is an id, never a new trust edge.
    if (b.kind !== "goods") {
      const deliver = para(o.deliver, 800);
      if (deliver) b.deliver = deliver;
      const caps = (Array.isArray(o.caps) ? o.caps : []).map((x) => str(x, 32)).filter(Boolean).slice(0, 8);
      if (caps.length) b.caps = caps;
      if (VIS.has(o.vis) && o.vis !== "public") b.vis = o.vis;
      const who = (Array.isArray(o.who) ? o.who : []).map((x) => String(x || "").toLowerCase()).filter((x) => PUB_RE.test(x)).slice(0, 16);
      if (b.vis === "people" && who.length) b.who = who;
      const of = str(o.of, 40);
      if (ID_RE.test(of)) b.of = of;
      const split = num(o.split, 0, 1);
      if (b.of && split != null) b.split = +split.toFixed(2);
      const miles = (Array.isArray(o.miles) ? o.miles : []).map((m) => {
        const x = obj(m);
        const title = str(x.title, 80);
        const id = segOf(x.id || title).slice(0, 16);
        return title && id ? { id, title } : null;
      }).filter(Boolean).slice(0, 8);
      if (miles.length) b.miles = miles;
      const ag = obj(o.agent);
      const aid = str(ag.id || (typeof o.agent === "string" ? o.agent : ""), 24);
      if (aid) b.agent = { id: aid, name: str(ag.name, 40) || aid };
      const deadline = num(o.deadline, 0, Date.now() + TTL_MAX * 2);
      if (deadline) b.deadline = deadline;
      if (o.free === true) { b.free = true; delete b.price; }
      const depth = num(o.depth, 0, CHAIN_MAX);
      if (b.of && depth) b.depth = depth;
    }
    return b;
  }

  // ---- menus --------------------------------------------------------------------------------
  const LISTING = "item";
  const GOODS = ["axes", "skus", "stock", "tiers", "moq", "lead", "unit"];
  /** What can be ordered on an offer: its menu, or a goods listing as its own single item. */
  function sectionsOf(b) {
    if (b.menu) return b.menu;
    if (b.side !== "offer" || b.kind !== "goods") return null;
    const item = { id: LISTING, name: b.title || LISTING };
    if (b.price) item.price = b.price.amt;
    for (const f of GOODS) if (b[f] != null) item[f] = b[f];
    return [{ id: LISTING, title: b.title, cur: (b.price && b.price.cur) || "HKD", items: [item] }];
  }
  /** Unit price at a quantity: the deepest tier reached, keeping the SKU's own difference from the base. */
  function unitAt(item, sku, qty) {
    const base = item.price || 0;
    const own = sku && sku.price != null ? sku.price : base;
    const tier = (item.tiers || []).filter((t) => qty >= t.min).pop();
    return tier ? tier.price + own - base : own;
  }
  /** Where a line's stock is counted: its SKU, else the item; null when nobody counts it. */
  function stockOf(item, sku) { const n = sku ? sku.stock : item.stock; return n == null ? null : n; }
  /**
   * Price a cart against menu sections. picks are "group:opt" paths; nested ones join with ">".
   * A line on an item with axes names its SKU; tiers and the minimum count the item's whole
   * quantity across lines; stock counts per SKU and comes back as `short` when a cart wants more.
   */
  function priceCart(sections, cart) {
    const bySec = new Map((sections || []).map((s) => [s.id, s]));
    const lines = [];
    const errors = [];
    const rows = (Array.isArray(cart) ? cart : []).map(obj);
    const perItem = new Map(), want = new Map();
    const qtyOf = (r) => Math.max(1, Math.min(QTY_MAX, Math.round(Number(r.qty) || 1)));
    for (const r of rows) perItem.set(r.section + "/" + r.item, (perItem.get(r.section + "/" + r.item) || 0) + qtyOf(r));
    let total = 0, quote = false, cur = "";
    for (const r of rows) {
      const sec = bySec.get(r.section);
      const item = sec && sec.items.find((i) => i.id === r.item);
      if (!item || item.off) { errors.push("unavailable: " + (r.item || "?")); continue; }
      const qty = qtyOf(r), all = perItem.get(r.section + "/" + r.item);
      let sku = null;
      if (item.axes && item.axes.length) {
        sku = (item.skus || []).find((s) => s.id === r.sku) || null;
        if (!sku || sku.off) { errors.push(item.name + ": " + (r.sku ? r.sku + " unavailable" : "choose " + item.axes.map((a) => a.name).join(" · "))); continue; }
      }
      if (item.moq && all < item.moq) errors.push(item.name + ": minimum order " + item.moq);
      const left = stockOf(item, sku);
      if (left != null) {
        const key = sec.id + "/" + item.id + "/" + (sku ? sku.id : "");
        const w = want.get(key) || { section: sec.id, item: item.id, sku: sku ? sku.id : undefined, name: item.name + (sku ? " · " + sku.id : ""), left, want: 0 };
        w.want += qty;
        want.set(key, w);
      }
      const picks = new Set((Array.isArray(r.picks) ? r.picks : []).map(String));
      const chosenIds = new Set([...picks].map((p) => p.split(">").pop().split(":")[1]));
      let unit = unitAt(item, sku, all);
      const labels = [];
      const walk = (groups, prefix) => {
        for (const g of groups || []) {
          const chosen = g.opts.filter((o) => picks.has(prefix + g.id + ":" + o.id));
          if (chosen.length < g.min) errors.push(item.name + " · " + (g.label || g.id) + ": choose " + g.min);
          if (chosen.length > g.max) errors.push(item.name + " · " + (g.label || g.id) + ": at most " + g.max);
          for (const o of chosen) {
            unit += o.delta || 0;
            labels.push(o.label);
            for (const need of o.requires || []) if (!chosenIds.has(need)) errors.push(o.label + " needs " + need);
            for (const ex of o.excludes || []) if (chosenIds.has(ex)) errors.push(o.label + " excludes " + ex);
            if (o.groups) walk(o.groups, prefix + g.id + ":" + o.id + ">");
          }
        }
      };
      walk(item.groups, "");
      if (item.quote) quote = true;
      cur = cur || sec.cur;
      const line = { section: sec.id, item: item.id, name: item.name, qty, unit: +unit.toFixed(2), sum: +(unit * qty).toFixed(2), picks: labels };
      if (sku) line.sku = sku.id;
      if (item.lead) line.lead = item.lead;
      lines.push(line);
      total += unit * qty;
    }
    const short = [...want.values()].filter((w) => w.want > w.left);
    for (const w of short) errors.push(w.name + (w.left ? ": only " + w.left + " left" : ": out of stock"));
    return { total: quote ? null : +total.toFixed(2), cur: cur || "HKD", lines, errors, quote, short };
  }

  // ---- index --------------------------------------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        idx: new Map(), byId: new Map(), inv: new Map(), df: new Map(), byAuthor: new Map(),
        kids: new Map(), touch: new Map(), dup: new Map(), rep: new Map(), waiting: new Map(), needs: new Map(),
        assoc: new Map(), assocT: 0, queue: new Map(), flushT: 0, waitT: 0, waitBusy: false, sweepT: 0, ready: null, focus: null,
        duty: null, here: null, skip: null, autoAt: 0, loaded: false, menuT: 0, pend: new Map(), actLater: new Map(), byOf: new Map(),
        off: null,
      };
      S.set(k, s);
    }
    return s;
  }
  /** Local view filter from trust private exceptions on hub/market; never mutates tags, deny, or bonds. */
  async function hiddenSet(k) {
    if (k.trust && typeof k.trust._localTrustIndex === "function") await k.trust._localTrustIndex().catch(() => {});
    const set = new Set(k.trust && typeof k.trust.personCutsAt === "function" ? k.trust.personCutsAt(["hub", "market"]) : []);
    set.delete(String((k.id && k.id.pubHex) || "").toLowerCase());
    return set;
  }
  async function notice(k, id, e, title, body) {
    const nsvc = k._svc && k._svc.get("notify");
    if (!nsvc || typeof nsvc.push !== "function") return;
    const app = isWork(e.body) ? "agents" : "market";
    await nsvc.push({ id: "mk-" + id, kind: app, app, title, body: body || "", open: { path: ["hub", app], cmd: "open", arg: e.key.split("\n").join("/") } });
  }
  const amtText = (n, cur) => (n == null ? "" : (n + " " + (cur || "")).trim());
  function emit(k, t, key) {
    const s = st(k);
    s.queue.set(t + "|" + key, { t, key: String(key).split("\n").join("/") });
    if (s.flushT) return;
    s.flushT = unref(setTimeout(() => {
      s.flushT = 0;
      const changes = [...s.queue.values()];
      s.queue.clear();
      if (changes.length && k.emit) k.emit("market", { changes });
    }, FLUSH_MS));
  }
  function needSoon(k, segs) {
    const s = st(k);
    const key = keyOf(segs);
    if (s.needs.has(key) || !k.port) return;
    s.needs.set(key, unref(setTimeout(() => { s.needs.delete(key); k.port.clearNeed(segs).catch(() => null); }, NEED_MS)));
    k.port.need(segs).catch(() => null);
  }
  function waitFor(k, segs, pub, rec) {
    const s = st(k);
    s.waiting.set(keyOf(segs), { segs, pub, rec, since: Date.now() });
    needSoon(k, segs);
    if (s.waitT) return;
    s.waitT = unref(setInterval(() => {
      if (s.waitBusy) return;
      s.waitBusy = true;
      (async () => {
        try {
          for (const [key, w] of [...s.waiting]) {
            const body = await k.blobs.getJSON(w.rec.hash).catch(() => null);
            if (body) { s.waiting.delete(key); indexBody(k, w.segs, w.pub, w.rec, body); }
            else if (Date.now() - w.since > NEED_MS) s.waiting.delete(key);
          }
          if (!s.waiting.size) { clearInterval(s.waitT); s.waitT = 0; }
        } finally { s.waitBusy = false; }
      })();
    }, WAIT_MS));
  }
  function idf(s, t) { return Math.log((s.idx.size + 2) / ((s.df.get(t) || 0) + 1)) + 1; }
  function unlink(s, e) {
    if (!e.parent) {
      for (const t of e.tf.keys()) {
        const set = s.inv.get(t);
        if (set) { set.delete(e.key); if (!set.size) s.inv.delete(t); }
        const n = (s.df.get(t) || 1) - 1;
        if (n > 0) s.df.set(t, n); else s.df.delete(t);
      }
      const d = s.dup.get(e.tk);
      if (d) { d.delete(e.pub); if (!d.size) s.dup.delete(e.tk); }
    } else {
      const kids = s.kids.get(e.parent);
      if (kids) kids.delete(e.key);
    }
    const mine = s.byAuthor.get(e.pub);
    if (mine) mine.delete(e.key);
    if (s.byId.get(e.id) === e.key) s.byId.delete(e.id);
    if (!e.parent && e.body && e.body.of && s.byOf) {
      const set = s.byOf.get(e.body.of);
      if (set) { set.delete(e.key); if (!set.size) s.byOf.delete(e.body.of); }
    }
    s.idx.delete(e.key);
  }
  function link(s, e) {
    s.idx.set(e.key, e);
    s.byId.set(e.id, e.key);
    if (!s.byAuthor.has(e.pub)) s.byAuthor.set(e.pub, new Set());
    s.byAuthor.get(e.pub).add(e.key);
    if (e.parent) {
      if (!s.kids.has(e.parent)) s.kids.set(e.parent, new Set());
      s.kids.get(e.parent).add(e.key);
      return;
    }
    for (const t of e.tf.keys()) {
      if (!s.inv.has(t)) s.inv.set(t, new Set());
      s.inv.get(t).add(e.key);
      s.df.set(t, (s.df.get(t) || 0) + 1);
    }
    if (e.tk) {
      if (!s.dup.has(e.tk)) s.dup.set(e.tk, new Set());
      s.dup.get(e.tk).add(e.pub);
    }
    if (e.body.of) {
      if (!s.byOf.has(e.body.of)) s.byOf.set(e.body.of, new Set());
      s.byOf.get(e.body.of).add(e.key);
    }
  }
  /** Bounded memory: one author cannot flood it, and the oldest strangers leave first. */
  function bound(k, e) {
    const s = st(k);
    const me = k.id.pubHex;
    const theirs = s.byAuthor.get(e.pub);
    if (e.pub !== me && theirs && theirs.size > PER_AUTHOR) {
      const old = [...theirs].map((x) => s.idx.get(x)).filter(Boolean).sort((a, b) => a.ts - b.ts);
      for (const x of old.slice(0, theirs.size - PER_AUTHOR)) unlink(s, x);
    }
    if (s.idx.size <= INDEX_MAX) return;
    const now = Date.now();
    const pool = [...s.idx.values()].filter((x) => x.pub !== me)
      .sort((a, b) => ((a.body.exp < now) - (b.body.exp < now)) * -1 || a.ts - b.ts);
    for (const x of pool.slice(0, Math.ceil(INDEX_MAX * 0.05))) unlink(s, x);
  }
  function indexBody(k, segs, pub, rec, raw) {
    const s = st(k);
    const b = intentOf(obj(raw), false);
    if (!b) return null;
    const id = segs[segs.length - 1];
    const child = segs.length === 4;
    const path = child ? segs.slice() : [ROOT[0], (b.shards && b.shards[0]) || segs[1], id];
    const key = keyOf(path);
    const cur = s.idx.get(key);
    if (cur && cur.hash === rec.hash) { if (!cur.seen.includes(segs[1])) cur.seen.push(segs[1]); return cur; }
    if (cur && cur.rts > (rec.ts || 0)) return cur;
    if (cur) unlink(s, cur);
    const e = {
      key, path, id, pub, ts: idTs(id), rts: rec.ts || 0, hash: rec.hash, body: b, seen: [segs[1]],
      parent: child ? keyOf(segs.slice(0, 3)) : "", tf: child ? new Map() : vecOf(b), tk: child ? "" : textKey(b),
    };
    link(s, e);
    bound(k, e);
    emit(k, child ? "bid" : "post", key);
    const later = child && s.actLater.get(id);
    if (later) { s.actLater.delete(id); onAct(k, later.segs, later.pub); }
    const re = child && !cur && s.loaded && pub !== k.id.pubHex ? s.idx.get(e.parent) : null;
    if (re && re.pub === k.id.pubHex) {
      notice(k, b.cart ? id : re.id + "-" + pub.slice(0, 8), re, (b.from || pub.slice(0, 8)) + (b.cart ? " ordered from " : " answered ") + re.body.title, b.price ? amtText(b.price.amt, b.price.cur) : b.text).catch(() => {});
    }
    if (!child && s.loaded && b.side === "ask") autoTake(k, e).catch((err) => console.warn("market auto", err.message || err));
    if (child && s.loaded) autoAccept(k, e).catch((err) => console.warn("market instant", err.message || err));
    if (!child && !cur && s.loaded && b.cat && k.call) {
      Promise.resolve().then(() => k.call("trend.bump", { ns: "market.cat", token: b.cat, label: b.cat, who: pub, w: pub === k.id.pubHex ? 2 : 0.5 })).catch(() => {});
    }
    return e;
  }
  function onClaim(k, path, pub, rec) {
    const segs = String(path || "").split("\n");
    if (segs[0] !== ROOT[0] || segs.length < 3) return;
    const ti = segs.indexOf(TOUCH);
    if (ti >= 0) {
      if (ti === 3 && segs.length === 5 && segs[4] === String(pub).toLowerCase()) onTouch(k, segs, pub, rec).catch(() => {});
      return;
    }
    if (segs.length > 4) return;
    const id = segs[segs.length - 1];
    if (!isId(id) || !String(pub || "").toLowerCase().startsWith(authorPrefix(id))) return;
    const s = st(k);
    if (!rec || !rec.hash) {
      const key = keyOf(segs.length === 4 ? segs : [ROOT[0], segs[1], id]);
      const e = s.idx.get(key) || s.idx.get(s.byId.get(id) || "");
      if (e && e.pub === pub && (e.key === key || e.seen.length <= 1)) {
        unlink(s, e);
        emit(k, "gone", e.key);
      } else if (e) e.seen = e.seen.filter((x) => x !== segs[1]);
      return;
    }
    k.blobs.getJSON(rec.hash).then((body) => {
      if (body) indexBody(k, segs, pub, rec, body); else waitFor(k, segs, pub, rec);
    }).catch(() => waitFor(k, segs, pub, rec));
  }
  async function onTouch(k, segs, pub, rec) {
    const s = st(k);
    const parent = keyOf(segs.slice(0, 3));
    if (!s.touch.has(parent)) s.touch.set(parent, new Map());
    const map = s.touch.get(parent);
    if (!rec || !rec.hash) { map.delete(pub); emit(k, "touch", parent); return; }
    const body = obj(await k.blobs.getJSON(rec.hash).catch(() => null));
    if (!Object.keys(body).length) { needSoon(k, segs); return; }
    const t = { ts: Number(body.ts) || rec.ts || 0 };
    if (isId(body.accept)) t.accept = body.accept;
    const taken = (Array.isArray(body.deals) ? body.deals : []).filter(isId).slice(-500);
    if (t.accept && !taken.includes(t.accept)) taken.push(t.accept);
    if (taken.length) t.deals = taken;
    for (const f of ["prices", "counters"]) {
      if (!body[f] || typeof body[f] !== "object") continue;
      t[f] = {};
      for (const [id, v] of Object.entries(body[f])) { const n = num(v, 0, 1e12); if (isId(id) && n != null) t[f][id] = n; }
    }
    const price = num(body.price, 0, 1e12);
    if (price != null) t.price = price;
    if (body.done) t.done = true;
    if (body.cancel) t.cancel = true;
    if (Array.isArray(body.no)) t.no = body.no.filter(isId).slice(-200);
    const rate = num(body.rate, 1, 5);
    if (rate != null) t.rate = Math.round(rate);
    if (PUB_RE.test(String(body.with || ""))) t.with = body.with;
    if (body.text) t.text = str(body.text, 300);
    if (STEPS.includes(body.prog) || body.prog === "cancelled") t.prog = body.prog;
    if (body.flag === "dispute") t.flag = "dispute";
    if (body.miles && typeof body.miles === "object") {
      t.miles = {};
      for (const [id, v] of Object.entries(body.miles)) {
        const mid = segOf(id).slice(0, 16);
        if (mid && (v === "done" || v === "open")) t.miles[mid] = v;
      }
    }
    const was = map.get(pub) || {};
    map.set(pub, t);
    s.rep.clear();
    emit(k, "touch", parent);
    const p = s.idx.get(parent);
    if (p && s.loaded && pub === p.pub && p.pub !== k.id.pubHex) {
      const who = p.body.from || p.pub.slice(0, 8), cur = p.body.price && p.body.price.cur;
      for (const kid of s.kids.get(parent) || []) {
        const bid = s.idx.get(kid);
        if (!bid || bid.pub !== k.id.pubHex) continue;
        const has = (x, f) => (x[f] || []).includes(bid.id);
        if (has(t, "deals") && !has(was, "deals")) notice(k, bid.id + "-ok", p, who + " accepted your " + (bid.body.cart ? "order" : "offer"), p.body.title).catch(() => {});
        else if (t.counters && t.counters[bid.id] != null && t.counters[bid.id] !== (was.counters || {})[bid.id]) notice(k, bid.id + "-ctr", p, who + " countered " + amtText(t.counters[bid.id], cur), p.body.title).catch(() => {});
        else if (has(t, "no") && !has(was, "no")) notice(k, bid.id + "-no", p, who + " declined your " + (bid.body.cart ? "order" : "offer"), p.body.title).catch(() => {});
      }
    }
    if (p && t.deals && pub === p.pub && p.pub !== k.id.pubHex) {
      for (const id of t.deals) {
        const bid = s.idx.get(parent + "\n" + id);
        if (bid && bid.pub === k.id.pubHex) await openDealSide(k, p, bid, priceOfDeal(t, id)).catch((e) => console.warn("market deal", e.message || e));
      }
    }
  }
  async function loadAll(k) {
    const claims = [];
    await k.ledger.each(ROOT[0], (c) => { claims.push(c); });
    for (const c of claims) {
      const segs = c.path.split("\n");
      if (segs.includes(TOUCH)) { if (segs.length === 5) await onTouch(k, segs, c.pub, c); continue; }
      if (segs.length < 3 || segs.length > 4 || !c.hash) continue;
      const id = segs[segs.length - 1];
      if (!isId(id) || !String(c.pub).startsWith(authorPrefix(id))) continue;
      const body = await k.blobs.getJSON(c.hash).catch(() => null);
      if (body) indexBody(k, segs, c.pub, c, body);
    }
    const saved = await k.local.get(["market", "assoc"]).catch(() => null);
    for (const [a, row] of Object.entries(obj(saved))) st(k).assoc.set(a, new Map(Object.entries(obj(row))));
    st(k).focus = (await k.local.get(["market", "focus"]).catch(() => null)) || null;
    st(k).duty = (await k.local.get(["market", "duty"]).catch(() => null)) || null;
    st(k).skip = new Set((await k.local.get(["market", "skip"]).catch(() => null)) || []);
    st(k).loaded = true;
  }

  // ---- learning -----------------------------------------------------------------------------
  /** A deal accepted is a pair of vocabularies that turned out to mean one thing here. */
  function learn(k, a, b) {
    const s = st(k);
    const top = (v) => [...v].filter(([t]) => !t.startsWith("@")).sort((x, y) => y[1] * idf(s, y[0]) - x[1] * idf(s, x[0])).slice(0, 6).map(([t]) => t);
    const A = top(a), B = top(b);
    for (const x of A) for (const y of B) {
      if (x === y) continue;
      for (const [p, q] of [[x, y], [y, x]]) {
        if (!s.assoc.has(p)) s.assoc.set(p, new Map());
        const row = s.assoc.get(p);
        row.set(q, (row.get(q) || 0) + 1);
        if (row.size > 24) row.delete([...row].sort((m, n) => m[1] - n[1])[0][0]);
      }
    }
    if (s.assoc.size > ASSOC_MAX) for (const t of [...s.assoc.keys()].slice(0, s.assoc.size - ASSOC_MAX)) s.assoc.delete(t);
    clearTimeout(s.assocT);
    s.assocT = unref(setTimeout(() => {
      const out = {};
      for (const [t, row] of s.assoc) out[t] = Object.fromEntries(row);
      k.local.set(["market", "assoc"], out).catch(() => {});
    }, 2000));
  }
  function expand(s, v) {
    const out = new Map(v);
    let extra = 0;
    for (const [t, w] of v) {
      const row = s.assoc.get(t);
      if (!row) continue;
      for (const [u, c] of [...row].sort((x, y) => y[1] - x[1]).slice(0, 4)) {
        if (out.has(u) || extra >= 20) continue;
        out.set(u, w * 0.35 * Math.min(1, c / 3));
        extra++;
      }
    }
    return out;
  }
  function cosine(s, q, d) {
    let dot = 0, nq = 0, nd = 0;
    for (const [t, w] of q) {
      const i = idf(s, t);
      nq += (w * i) ** 2;
      const x = d.get(t);
      if (x) dot += w * x * i * i;
    }
    if (!dot) return 0;
    for (const [t, w] of d) nd += (w * idf(s, t)) ** 2;
    return dot / Math.sqrt(nq * nd);
  }

  // ---- fit ----------------------------------------------------------------------------------
  function radius(b) { return b.r || RADIUS[b.side]; }
  /** Place: point·point by both radii, a route carries whoever sits along it in its direction. */
  function geoFit(a, b) {
    const offer = a.side === "offer" ? a : b, ask = offer === a ? b : a;
    if (a.route && b.route) {
      const C = offer.route, P = ask.route;
      const det = C.detour || DETOUR;
      const x = toSegment(P.a, C.a, C.b), y = toSegment(P.b, C.a, C.b);
      if (x.d > det || y.d > det || x.t > y.t + 0.02) return { fit: 0, km: null };
      return { fit: 1 - 0.6 * (x.d + y.d) / (2 * det), km: +(x.d + y.d).toFixed(2) };
    }
    if (a.route || b.route) {
      const R = a.route ? a : b, P = a.route ? b : a;
      if (!P.at) return { fit: P.remote ? 0.5 : 0.7, km: null };
      const r = radius(P);
      const da = km(P.at, R.route.a), db = km(P.at, R.route.b);
      if (P.side === "offer" && da <= r && db <= r) return { fit: 1 - 0.5 * Math.max(da, db) / r, km: +da.toFixed(2) };
      const seg = toSegment(P.at, R.route.a, R.route.b);
      const det = Math.max(R.route.detour || DETOUR, P.side === "offer" ? r : 0);
      if (seg.d > det) return { fit: 0, km: +seg.d.toFixed(2) };
      return { fit: 1 - 0.6 * seg.d / det, km: +seg.d.toFixed(2) };
    }
    if (a.at && b.at) {
      const d = km(a.at, b.at);
      const lim = radius(a) + radius(b);
      if (d > lim) return { fit: 0, km: +d.toFixed(2) };
      return { fit: 1 - 0.6 * d / lim, km: +d.toFixed(2) };
    }
    if (!a.at && !b.at) return { fit: 1, km: null };
    const loose = a.at ? b : a;
    return { fit: loose.remote ? 0.55 : 0.65, km: null };
  }
  function timeFit(a, b) {
    if (!a.when || !b.when) return 1;
    if (a.when.from <= b.when.to && b.when.from <= a.when.to) return 1;
    const gapH = Math.min(Math.abs(a.when.from - b.when.to), Math.abs(b.when.from - a.when.to)) / 3.6e6;
    return gapH > 48 ? 0 : 1 / (1 + gapH / 6);
  }
  function jobOf(ask, offer) {
    const rt = ask.route || offer.route;
    let dist = rt ? km(rt.a, rt.b) : (ask.at && offer.at ? km(ask.at, offer.at) : 0);
    const w = ask.when || offer.when;
    const hours = w ? Math.max(1, (w.to - w.from) / 3.6e6) : 1;
    return { km: Math.max(1, dist), hours, qty: ask.qty || 1 };
  }
  /** A rate card: base + rate × units, never under its minimum. */
  function amountOf(p, job) {
    if (!p) return null;
    const n = p.per === "km" ? job.km : p.per === "hour" ? job.hours : p.per === "day" ? Math.ceil(job.hours / 24)
      : p.per === "item" || p.per === "seat" ? job.qty : 1;
    return Math.max(p.min || 0, (p.base || 0) + p.amt * n);
  }
  /**
   * The subjective meter. Each side states its own number and how far it would bend. They meet if
   * the buyer's ceiling reaches the seller's floor; the deal sits halfway inside that overlap.
   * A small gap is "near" — worth a counter-offer; a wide one never meets.
   */
  function priceFit(ask, offer) {
    const job = jobOf(ask, offer);
    const a = amountOf(ask.price, job), o = amountOf(offer.price, job);
    if (a == null || o == null) return { fit: 0.8, status: "open", deal: a == null ? o : a, cur: (ask.price || offer.price || {}).cur || "" };
    if (ask.price.cur !== offer.price.cur) return { fit: 0.6, status: "cur", deal: null, cur: "" };
    const ceil = a * (1 + ask.price.flex), floor = o * (1 - offer.price.flex);
    const out = { ask: +a.toFixed(2), offer: +o.toFixed(2), ceil: +ceil.toFixed(2), floor: +floor.toFixed(2), cur: ask.price.cur };
    if (floor <= ceil) {
      const deal = Math.max(floor, Math.min(ceil, (a + o) / 2));
      return Object.assign(out, { fit: 1, status: "ok", deal: +deal.toFixed(2), gap: 0 });
    }
    const gap = (floor - ceil) / Math.max(1e-9, ceil);
    if (gap > NEAR_GAP) return Object.assign(out, { fit: 0, status: "far", deal: null, gap: +gap.toFixed(3) });
    return Object.assign(out, { fit: 0.5 * (1 - gap / NEAR_GAP) + 0.1, status: "near", deal: +((floor + ceil) / 2).toFixed(2), gap: +gap.toFixed(3) });
  }
  function quality(s, e) {
    const u = e.tf.size;
    let q = u >= 4 ? 1 : u >= 2 ? 0.7 : 0.35;
    const t = e.body.title + e.body.text;
    if (t.length > 12) {
      const counts = new Map();
      for (const ch of t) counts.set(ch, (counts.get(ch) || 0) + 1);
      if (Math.max(...counts.values()) / t.length > 0.5) q *= 0.3;
    }
    const d = s.dup.get(e.tk);
    if (d && d.size > 4) q *= 0.3;
    return q;
  }
  function fresh(e) {
    const hl = HALF_LIFE[e.body.side];
    return 0.35 + 0.65 * Math.pow(0.5, Math.max(0, Date.now() - e.ts) / hl);
  }
  function trustW(imp, rep) {
    const level = imp ? imp.level || 0 : 0;
    let w = 0.4 + 0.12 * level;
    if (rep && rep.n && rep.avg >= 4) w += Math.min(0.3, 0.05 * rep.n);
    if (rep && rep.n >= 3 && rep.avg < 2.5) w *= 0.5;
    return w;
  }
  function live(e, now) { return !e.parent && e.body.exp > now && !e.closed; }
  function inScope(scope, imp) {
    if (scope === "mine") return !!(imp && imp.me);
    if (scope === "circle") return !!(imp && (imp.me || (imp.mine && imp.mine.length) || imp.vouch));
    if (scope === "world") return !(imp && (imp.me || (imp.mine && imp.mine.length)));
    return true;
  }

  // ---- reputation ---------------------------------------------------------------------------
  /** Ratings count only between the two people a signed accept actually joined. */
  function repOf(s, pub) {
    if (s.rep.has(pub)) return s.rep.get(pub);
    let n = 0, sum = 0, done = 0;
    for (const [pk, map] of s.touch) {
      const p = s.idx.get(pk);
      if (!p) continue;
      const acc = map.get(p.pub);
      if (!acc || !acc.deals) continue;
      for (const id of acc.deals) {
        const bid = s.idx.get(pk + "\n" + id);
        if (!bid) continue;
        const pair = [p.pub, bid.pub];
        if (!pair.includes(pub)) continue;
        const other = pair[0] === pub ? pair[1] : pair[0];
        const t = map.get(other);
        if (t && t.rate && (!t.with || t.with === pub)) { n++; sum += t.rate; }
        if (t && t.done) done++;
      }
    }
    const out = { n, avg: n ? +(sum / n).toFixed(2) : 0, done };
    s.rep.set(pub, out);
    return out;
  }

  // ---- cards --------------------------------------------------------------------------------
  function priceOfDeal(t, id) {
    if (t.prices && t.prices[id] != null) return t.prices[id];
    return t.accept === id && t.price != null ? t.price : null;
  }
  /** The latest answer the author took (asks take one; a shop takes every order it accepts). */
  function dealOf(s, e) {
    const map = s.touch.get(e.key);
    const acc = map && map.get(e.pub);
    if (!acc || !acc.deals || !acc.deals.length) return null;
    const id = acc.deals[acc.deals.length - 1];
    return { bid: id, price: priceOfDeal(acc, id), ts: acc.ts, n: acc.deals.length };
  }
  function dealFor(s, e, id) {
    const map = s.touch.get(e.key);
    const acc = map && map.get(e.pub);
    if (!acc || !acc.deals || !acc.deals.includes(id)) return null;
    return { bid: id, price: priceOfDeal(acc, id), ts: acc.ts };
  }
  /** A deal is named by its answer; an intent's own key means its latest deal. */
  function pairAt(k, key) {
    const s = st(k);
    const e = entryAt(k, key);
    if (e.parent) { const p = s.idx.get(e.parent); if (!p) throw new Error("no such intent"); return { intent: p, bidId: e.id }; }
    const d = dealOf(s, e);
    if (d) return { intent: e, bidId: d.bid };
    for (const kid of s.kids.get(e.key) || []) {
      const c = s.idx.get(kid);
      if (c && c.pub === k.id.pubHex && dealFor(s, e, c.id)) return { intent: e, bidId: c.id };
    }
    return { intent: e, bidId: "" };
  }
  function cardOf(k, e, imps, full) {
    const s = st(k);
    const b = e.body;
    const now = Date.now();
    const out = {
      key: e.key.split("\n").join("/"), path: e.path.slice(), id: e.id, side: b.side,
      author: { pub: e.pub, tid: b.from }, mine: e.pub === k.id.pubHex, ts: e.ts, exp: b.exp, expired: b.exp <= now,
      title: b.title, text: b.text, bids: (s.kids.get(e.key) || new Set()).size,
      accepted: dealOf(s, e), imp: (imps && imps[e.pub]) || null, rep: repOf(s, e.pub),
    };
    for (const f of ["role", "roles", "needs", "at", "r", "route", "when", "price", "qty", "cap", "remote", "words", "media", "re", "leg", "cart", "fee", "offer", "eta",
      "kind", "cond", "brand", "cat", "deliver", "caps", "vis", "who", "of", "split", "miles", "agent", "free", "deadline", "depth", ...GOODS]) {
      if (b[f] != null) out[f] = b[f];
    }
    if (b.photos) out.photos = full ? b.photos : b.photos.slice(0, 1);
    if (b.menu) out.menu = full ? b.menu : { sections: b.menu.length, items: b.menu.reduce((n, x) => n + x.items.length, 0) };
    if (b.kind === "goods" && b.side === "offer") Object.assign(out, glance(b), full && !b.menu ? { sections: sectionsOf(b) } : {});
    return out;
  }
  /** A goods card at a glance: price range, units left (null = nobody counts), a cover. */
  function glance(b) {
    let lo = null, hi = null, left = null, cover = "";
    const secs = sectionsOf(b) || [];
    for (const it of secs.flatMap((s) => s.items)) {
      if (it.off) continue;
      if (!cover && !b.photos && it.img) cover = it.img;
      const skus = (it.skus || []).filter((x) => !x.off);
      for (const x of skus.length ? skus : [null]) {
        const p = x && x.price != null ? x.price : it.price;
        if (p != null) { lo = lo == null ? p : Math.min(lo, p); hi = hi == null ? p : Math.max(hi, p); }
        const n = stockOf(it, x);
        if (n != null) left = (left || 0) + n;
      }
    }
    const cur = (secs[0] && secs[0].cur) || (b.price && b.price.cur) || "HKD";
    return cover ? { from: lo, upto: hi, left, cur, cover } : { from: lo, upto: hi, left, cur };
  }
  async function impsOf(k, entries) {
    const pubs = new Set();
    for (const e of entries) pubs.add(e.pub);
    return pubs.size ? k.trust.impressions([...pubs]) : {};
  }

  // ---- match --------------------------------------------------------------------------------
  /** One pair, before trust: null when any dimension rules it out. */
  function fitOne(s, q, qv, e) {
    const sim = cosine(s, qv, e.tf);
    if (sim < SIM_MIN) return null;
    const geo = geoFit(q.body, e.body);
    if (!geo.fit) return null;
    const time = timeFit(q.body, e.body);
    if (!time) return null;
    const ask = q.body.side === "ask" ? q.body : e.body, offer = ask === q.body ? e.body : q.body;
    const price = priceFit(ask, offer);
    if (!price.fit) return null;
    return { e, sim, geo, time, price, base: Math.pow(sim, 0.6) * geo.fit * time * price.fit * quality(s, e) * fresh(e) };
  }
  /**
   * Counterparts for one intent (or a draft not yet posted): opposite side, live, sorted by how
   * well everything fits. fit = meaning^0.6 × place × time × price × trust × quality × freshness.
   */
  async function matchFor(k, q, o) {
    const s = st(k);
    const off = await hiddenSet(k);
    const now = Date.now();
    const want = q.body.side === "ask" ? "offer" : "ask";
    const qv = expand(s, q.tf);
    const cand = new Set();
    for (const t of qv.keys()) {
      const set = s.inv.get(t);
      if (!set) continue;
      for (const key of set) { cand.add(key); if (cand.size > 6000) break; }
    }
    const pre = [];
    for (const key of cand) {
      const e = s.idx.get(key);
      if (!e || !live(e, now) || e.body.side !== want || e.key === q.key) continue;
      if (e.pub !== k.id.pubHex && off.has(e.pub)) continue;
      if (e.pub === k.id.pubHex && !o.mine) continue;
      const x = fitOne(s, q, qv, e);
      if (x) pre.push(x);
    }
    pre.sort((a, b) => b.base - a.base);
    const top = pre.slice(0, 300);
    const imps = await impsOf(k, top.map((x) => x.e));
    const scope = o.scope || "all";
    const out = [];
    for (const x of top) {
      const imp = imps[x.e.pub];
      if (!inScope(scope, imp)) continue;
      const rep = repOf(s, x.e.pub);
      const score = x.base * trustW(imp, rep);
      out.push({ card: cardOf(k, x.e, imps), fit: {
        score: +score.toFixed(4), sim: +x.sim.toFixed(3), geo: +x.geo.fit.toFixed(3), km: x.geo.km,
        time: +x.time.toFixed(3), price: x.price, trust: imp ? imp.level || 0 : 0,
      } });
    }
    out.sort((a, b) => b.fit.score - a.fit.score);
    return out.slice(0, Math.max(1, Math.min(100, Number(o.limit) || 20)));
  }
  function draftOf(k, p, side) {
    const b = intentOf(Object.assign({}, p, { from: k.id.traceid }, side ? { side } : {}), true);
    return { key: "", pub: k.id.pubHex, id: "", ts: Date.now(), body: b, tf: vecOf(b) };
  }
  function entryAt(k, key) {
    const s = st(k);
    const segs = toSegs(key);
    const e = s.idx.get(keyOf(segs)) || s.idx.get(s.byId.get(segs[segs.length - 1]) || "");
    if (!e) throw new Error("no such intent");
    return e;
  }
  /**
   * Many hands for one need: each role of an ask is matched in turn, a role that starts "prev"
   * picks up where the previous provider is, one that ends "me" drops at the ask. A beam keeps
   * the best few chains; the bundle's total is metered against the ask's whole budget.
   */
  async function plan(k, ask, o) {
    const roles = (ask.body.roles && ask.body.roles.length) ? ask.body.roles : [{ role: ask.body.role || "do", need: ask.body.title || ask.body.text }];
    let beam = [{ legs: [], score: 1, total: 0, open: false, at: null }];
    for (const [i, r] of roles.entries()) {
      const next = [];
      for (const b of beam) {
        const draft = Object.assign({}, ask.body, {
          title: r.need || ask.body.title, text: r.need ? "" : ask.body.text, role: r.role, roles: undefined, route: undefined, at: undefined,
          price: ask.body.price ? Object.assign({}, ask.body.price, { amt: ask.body.price.amt * (r.share != null ? r.share : 1 / roles.length) }) : undefined,
        });
        if (r.from === "prev" && b.at && ask.body.at) draft.route = { a: b.at, b: ask.body.at };
        else if (ask.body.route) draft.route = ask.body.route;
        else if (ask.body.at) draft.at = ask.body.at;
        const q = draftOf(k, draft, "ask");
        const hits = await matchFor(k, q, { limit: o.width || 4, scope: o.scope });
        for (const h of hits) {
          const amt = h.fit.price.deal != null ? h.fit.price.deal : (h.card.price ? h.card.price.amt : null);
          next.push({
            legs: b.legs.concat([{ role: r.role, need: r.need, card: h.card, fit: h.fit, amt }]),
            score: b.score * h.fit.score, total: b.total + (amt || 0), open: b.open || amt == null,
            at: h.card.at || (h.card.route && h.card.route.b) || b.at,
          });
        }
      }
      next.sort((x, y) => y.score - x.score);
      beam = next.slice(0, 6);
      if (!beam.length) return { roles, bundles: [], missing: roles[i].role };
    }
    const budget = ask.body.price ? ask.body.price.amt * (1 + ask.body.price.flex) : null;
    const bundles = beam.map((b) => {
      let fit = 1, status = b.open ? "open" : "ok";
      if (budget != null && !b.open && b.total > budget) {
        const gap = (b.total - budget) / budget;
        fit = gap > NEAR_GAP ? 0 : 0.5 * (1 - gap / NEAR_GAP) + 0.1;
        status = fit ? "near" : "far";
      }
      return { legs: b.legs.map(({ at, ...x }) => x), total: +b.total.toFixed(2), budget, status, score: +(b.score * fit).toFixed(5) };
    }).filter((b) => b.score > 0).sort((x, y) => y.score - x.score);
    return { roles, bundles: bundles.slice(0, 5) };
  }

  // ---- write --------------------------------------------------------------------------------
  function newId(k) {
    return String(Date.now()).padStart(14, "0") + "-" + k.id.pubHex.slice(0, 12) + "-" + Math.random().toString(36).slice(2, 6).padEnd(4, "0");
  }
  /** Where an intent is filed: every cell it touches, or the placeless shard plus its rarest words. */
  function shardsOf(k, b, tf) {
    if (b.route) return routeCells(b.route);
    if (b.at) return [cellOf(b.at)];
    const s = st(k);
    const out = [PLACELESS];
    if (b.role) out.push(PLACELESS + "@" + b.role);
    const words = [...tf].filter(([t]) => !t.startsWith("@") && t.length >= 2)
      .sort((x, y) => y[1] * idf(s, y[0]) * Math.min(4, y[0].length) - x[1] * idf(s, x[0]) * Math.min(4, x[0].length));
    for (const [t] of words.slice(0, WORD_SHARDS)) out.push(PLACELESS + t);
    return out;
  }
  async function writeIntent(k, path, b) {
    const s = st(k);
    const rec = await k.db.writeJSON(path, b);
    return indexBody(k, path, k.id.pubHex, { hash: rec.hash, ts: rec.ts }, b) || s.idx.get(keyOf(path));
  }
  /** Every shard the body names gets a copy; the first is the one indexed. */
  async function fileIntent(k, id, b) {
    let e = null;
    for (const [i, sh] of b.shards.entries()) {
      const path = [ROOT[0], sh, id];
      if (i === 0) e = await writeIntent(k, path, b);
      else await k.db.writeJSON(path, b);
    }
    await holdShards(k, b.shards);
    return e;
  }
  function taskById(k, id) {
    const s = st(k);
    const e = s.idx.get(s.byId.get(id) || "");
    return e && !e.parent ? e : null;
  }
  function kidsOf(k, id) {
    const s = st(k);
    return [...(s.byOf.get(id) || [])].map((key) => s.idx.get(key)).filter((e) => e && !e.parent);
  }
  /** Author, an applicant, or a party of an ancestor task. Walks stop on a repeated id. */
  function taskParty(k, e) {
    if (!e) return false;
    const s = st(k);
    const seen = new Set();
    let cur = e;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.pub === k.id.pubHex) return true;
      for (const kid of s.kids.get(cur.key) || []) {
        const c = s.idx.get(kid);
        if (c && c.pub === k.id.pubHex) return true;
      }
      const acc = (s.touch.get(cur.key) || new Map()).get(cur.pub);
      if (acc && (acc.deals || []).some((id) => (s.idx.get(cur.key + "\n" + id) || {}).pub === k.id.pubHex)) return true;
      cur = cur.body.of ? taskById(k, cur.body.of) : null;
    }
    return false;
  }
  function canRead(k, e, imps) {
    if (taskParty(k, e)) return true;
    const vis = e.body.vis || "public";
    if (vis === "people") return (e.body.who || []).includes(k.id.pubHex);
    if (vis === "circle") return inScope("circle", imps && imps[e.pub]);
    return true;
  }
  function mayDelegate(k, parent) {
    if (parent.pub === k.id.pubHex) return true;
    const s = st(k);
    const acc = (s.touch.get(parent.key) || new Map()).get(parent.pub);
    return !!(acc && (acc.deals || []).some((id) => (s.idx.get(parent.key + "\n" + id) || {}).pub === k.id.pubHex));
  }
  function chainDepth(k, ofId, selfId) {
    const seen = new Set();
    if (selfId) seen.add(selfId);
    let cur = taskById(k, ofId);
    let depth = 0;
    if (!cur) throw new Error("no such parent task");
    while (cur) {
      if (seen.has(cur.id)) throw new Error("delegation cycle");
      seen.add(cur.id);
      depth++;
      if (depth > CHAIN_MAX) throw new Error("chain is too deep");
      cur = cur.body.of ? taskById(k, cur.body.of) : null;
    }
    return depth;
  }
  function splitOk(k, parentId, selfId, split) {
    if (split == null) return;
    let used = split;
    for (const c of kidsOf(k, parentId)) {
      if (c.id === selfId) continue;
      used += c.body.split || 0;
    }
    if (used > 1.001) throw new Error("reward split exceeds the task");
  }
  function bindTask(k, b, selfId) {
    if (!b.of) return;
    const parent = taskById(k, b.of);
    if (!parent) throw new Error("no such parent task");
    b.depth = chainDepth(k, b.of, selfId);
    if (!mayDelegate(k, parent)) throw new Error("only a party of that task can delegate");
    splitOk(k, parent.id, selfId, b.split);
  }
  function keepTask(b, prev, o) {
    if (!prev) return;
    for (const f of ["deliver", "caps", "vis", "who", "of", "split", "miles", "agent", "free", "deadline", "depth"]) {
      if (o[f] == null && prev[f] != null) b[f] = prev[f];
    }
  }
  function progOf(s, e) {
    const map = s.touch.get(e.key);
    if (!map) return { step: "", flag: "" };
    const rank = (x) => (x === "cancelled" ? -1 : STEPS.indexOf(x));
    let step = "", best = -2, flag = "";
    for (const t of map.values()) {
      if (t.flag === "dispute") flag = "dispute";
      if (!t.prog) continue;
      const r = rank(t.prog);
      if (r > best) { best = r; step = t.prog; }
    }
    return { step, flag };
  }
  async function fanProg(k, intent) {
    if (!intent || !intent.body.of || !k.pushClaim) return;
    const parent = taskById(k, intent.body.of);
    if (!parent || parent.pub === k.id.pubHex) return;
    await k.pushClaim([...intent.path, TOUCH, k.id.pubHex], { pub: parent.pub, tid: parent.body.from }).catch(() => {});
  }
  async function stampAgent(k, o, b) {
    if (o.agent == null) return;
    if (o.agent === false) { delete b.agent; return; }
    const id = str(obj(o.agent).id || o.agent, 24);
    if (!id) return;
    const list = await k.call("mi.list").catch(() => []);
    const a = (list || []).find((x) => x.id === id);
    if (!a) throw new Error("no such agent");
    const G = window.LT.Gate;
    if (G && G.reachOk && !(await G.reachOk(k, ["hub", "engine", "mi", id], ["market"], "write"))) throw new Error("agent cannot reach the square");
    b.agent = { id: a.id, name: str(a.name, 40) || a.id };
  }
  async function noteDeal(k, segs, by) {
    if (by === k.id.pubHex) return;
    const body = obj(await k.db.resolveJSON(segs).catch(() => null));
    const bid = st(k).idx.get(st(k).byId.get(segs[7]) || "");
    const intent = bid && st(k).idx.get(bid.parent);
    if (!intent || intent.pub !== k.id.pubHex) return;
    if (body.step === "delivered" || body.step === "done") {
      notice(k, segs[7] + "-" + body.step, intent, (body.step === "done" ? "Work finished: " : "Delivery to review: ") + (intent.body.title || "task"), "").catch(() => {});
    } else if (body.dispute) notice(k, segs[7] + "-flag", intent, "A dispute was opened", intent.body.title || "").catch(() => {});
  }
  async function bodyOf(k, o, base) {
    const b = intentOf(Object.assign({}, o, base, { from: k.id.traceid, shards: undefined }), true);
    if (b.side === "offer" && o.menu === true) {
      const m = menuOf(await shopSections(k, k.id.traceid, k.id.pubHex));
      if (m) b.menu = m;
      if (!KINDS.has(o.kind)) b.kind = "goods";
    }
    return b;
  }
  async function post(k, p) {
    const o = obj(p);
    const b = await bodyOf(k, o, { ts: Date.now(), re: o.re });
    await stampAgent(k, o, b);
    if (b.of) bindTask(k, b, "");
    const id = newId(k);
    b.shards = shardsOf(k, b, vecOf(b));
    const e = await fileIntent(k, id, b);
    const to = b.re && st(k).idx.get(keyOf(b.re));
    if (to && to.pub !== k.id.pubHex && k.pushClaim) k.pushClaim(e.path, { pub: to.pub, tid: to.body.from }).catch(() => {});
    return cardOf(k, e, await impsOf(k, [e]), true);
  }
  /**
   * Rewrite my intent in place: same id, so its answers, touches and deals stay with it. It stays
   * filed wherever it already was and joins any new shard its words or place now name.
   */
  async function edit(k, p) {
    const o = obj(p);
    const e = entryAt(k, o.key);
    if (e.pub !== k.id.pubHex || e.parent) throw new Error("only the author edits it");
    const b = await bodyOf(k, o, { side: e.body.side, ts: Date.now(), exp: o.ttl ? undefined : o.exp || e.body.exp, re: o.re || e.body.re });
    keepTask(b, e.body, o);
    await stampAgent(k, o, b);
    if (b.of) bindTask(k, b, e.id);
    b.shards = [...new Set([...(e.body.shards || [e.path[1]]), ...shardsOf(k, b, vecOf(b))])].slice(0, 16);
    const next = await fileIntent(k, e.id, b);
    return cardOf(k, next, await impsOf(k, [next]), true);
  }
  async function close(k, p) {
    const e = entryAt(k, obj(p).key || p);
    if (e.pub !== k.id.pubHex) throw new Error("only the author closes it");
    const paths = e.parent ? [e.path] : (e.body.shards || [e.path[1]]).map((sh) => [ROOT[0], sh, e.id]);
    for (const path of paths) await k.ledger.claim(k.id, path, "");
    return true;
  }
  /** An answer filed under the intent itself: a bid on an ask, an order on an offer. */
  async function bid(k, p) {
    const o = obj(p);
    const target = entryAt(k, o.re);
    if (target.parent) throw new Error("answer the intent, not a bid");
    if (target.pub === k.id.pubHex) throw new Error("that is your own");
    if (!live(target, Date.now())) throw new Error("it has closed");
    const side = target.body.side === "ask" ? "offer" : "ask";
    let price = o.price;
    const secs = o.cart && (target.body.menu ? await menuNow(k, target) : sectionsOf(target.body));
    if (secs) {
      const q = priceCart(secs, o.cart);
      if (q.errors.length) throw new Error(q.errors[0]);
      // A price named beside a cart is an offer on it; without one the cart's own total stands.
      if (q.total != null && !o.price) price = { amt: q.total + (Number(o.fee) || 0), cur: q.cur, per: "once", flex: 0 };
    }
    const exact = geoOf(o.at, false);
    const b = intentOf(Object.assign({}, o, {
      side, from: k.id.traceid, ts: Date.now(), re: target.path, price, exp: target.body.exp,
      title: o.title || (o.cart ? "Order" : ""), at: o.at, shards: undefined,
    }), true);
    await stampAgent(k, o, b);
    const id = newId(k);
    const e = await writeIntent(k, [...target.path, id], b);
    if (exact || o.note) await k.local.set(["market", "private", id], { at: exact, note: str(o.note, 300) }).catch(() => {});
    await holdShards(k, [target.path[1]]);
    if (k.pushClaim) k.pushClaim(e.path, { pub: target.pub, tid: target.body.from }).catch(() => {});
    return cardOf(k, e, await impsOf(k, [e]), true);
  }
  async function touchMine(k, parent, patch) {
    const s = st(k);
    const path = [...parent.path, TOUCH, k.id.pubHex];
    const cur = Object.assign({}, (s.touch.get(parent.key) || new Map()).get(k.id.pubHex) || {});
    const next = Object.assign(cur, patch, { ts: Date.now() });
    for (const [f, v] of Object.entries(next)) if (v == null) delete next[f];
    const rec = await k.db.writeJSON(path, next);
    await onTouch(k, path, k.id.pubHex, rec);
    return next;
  }
  function dealPath(k, peerTid, peerPub, id) { return [...k.trust.chatPath(peerTid, peerPub), DEAL, id]; }
  function theirDealPath(k, peerTid, peerPub, id) {
    return ["profile", peerTid, peerPub, window.LT.TO_SEG || "to", k.id.traceid, k.id.pubHex, DEAL, id];
  }
  /** Both sides of a deal get a private lane between them, kept live while the deal is. */
  async function dealLaws(k, tid, pub) {
    if (!(await k.trust.tagsOf(pub)).includes(DEAL_TAG)) await k.trust.tagUser(DEAL_TAG, pub, { traceid: tid });
    const raw = "E:" + LIVE_FREQ + ":D:O:" + window.LT.threadTag(pub);
    for (const path of [[...k.trust.chatPath(tid, pub), DEAL], theirDealPath(k, tid, pub, "").slice(0, -1)]) {
      const scope = await k.trust.pathTagsFor(path).catch(() => null);
      const tags = scope && !scope.cut && scope.at === keyOf(path) ? scope.tags || [] : [];
      if (!(tags.length === 1 && tags[0].raw === raw)) await k.trust.setPathTags(path, [raw]);
    }
  }
  async function writeDeal(k, peer, intent, bidE, patch) {
    const path = dealPath(k, peer.tid, peer.pub, bidE.id);
    const cur = obj(await k.db.resolveJSON(path).catch(() => null));
    const next = Object.assign({ intent: intent.path, bid: bidE.path, step: "accepted", ts: Date.now() }, cur, patch, { ts: Date.now() });
    await k.db.writeJSON(path, next);
    if (k.pushClaim) k.pushClaim(path, peer).catch(() => {});
    emit(k, "deal", intent.key);
    return next;
  }
  /** A hand-off code is owed from the moment of acceptance, before its hash has travelled. */
  function codeDue(intent, bidE) {
    const b = intent.body;
    return b.side === "ask" ? !!b.code || (!!(b.at || b.route) && !b.leg) : !!(bidE && bidE.body.at);
  }
  /** Runner legs of an order carry the customer's drop and code once their side of the deal lands. */
  async function fillLegs(k, bidE) {
    const s = st(k), me = k.id.pubHex;
    if (!bidE || !bidE.parent) return;
    const theirs = obj(await k.db.resolveJSON(theirDealPath(k, bidE.body.from, bidE.pub, bidE.id)).catch(() => null));
    if (!theirs.drop) return;
    for (const key of [...(s.byAuthor.get(me) || [])]) {
      const leg = s.idx.get(key);
      if (!leg || leg.parent || !leg.body.leg || keyOf(leg.body.re || []) !== bidE.key) continue;
      for (const id of ((s.touch.get(leg.key) || new Map()).get(me) || {}).deals || []) {
        const runner = s.idx.get(leg.key + "\n" + id);
        if (!runner) continue;
        const cur = obj(await k.db.resolveJSON(dealPath(k, runner.body.from, runner.pub, id)).catch(() => null));
        if (cur.drop && (cur.codeHash || !theirs.codeHash)) continue;
        await writeDeal(k, { tid: runner.body.from, pub: runner.pub }, leg, runner, Object.assign({ drop: theirs.drop, note: theirs.note || "" },
          theirs.codeHash ? { codeHash: theirs.codeHash, codeRef: theirs.codeRef } : {}));
      }
    }
  }
  /**
   * Hand-off code: the client keeps four digits on this device and publishes only their hash in
   * the deal; whoever delivers proves the hand-off by typing what the client tells them.
   */
  async function handoff(k, intentId) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    await k.local.set(["market", "code", intentId], code).catch(() => {});
    return { codeHash: await codeHash(code, intentId), codeRef: intentId };
  }
  async function codeHash(code, ref) {
    return window.LT.U.hex(await window.LT.U.sha256(window.LT.U.utf8(String(code).trim() + ":" + ref)));
  }
  /** The bidder's side of an accepted deal: link back, hand over what was kept private. */
  async function openDealSide(k, intent, bidE, price) {
    const peer = { tid: intent.body.from, pub: intent.pub };
    await dealLaws(k, peer.tid, peer.pub);
    const priv = obj(await k.local.get(["market", "private", bidE.id]).catch(() => null));
    const cur = obj(await k.db.resolveJSON(dealPath(k, peer.tid, peer.pub, bidE.id)).catch(() => null));
    if (cur.step) return cur;
    const role = intent.body.side === "ask" ? "provider" : "client";
    const patch = { price: price == null ? null : price, role };
    if (priv.at) patch.drop = priv.at;
    if (priv.note) patch.note = priv.note;
    if (role === "client" && priv.at) Object.assign(patch, await handoff(k, bidE.id));
    learn(k, bidE.body.offer ? (st(k).idx.get(keyOf(bidE.body.offer)) || bidE).tf : vecOf(bidE.body), intent.tf);
    return writeDeal(k, peer, intent, bidE, patch);
  }
  async function accept(k, p) {
    const o = obj(p);
    const s = st(k);
    const intent = entryAt(k, o.re);
    if (intent.pub !== k.id.pubHex) throw new Error("only the author accepts");
    const bidE = s.idx.get(intent.key + "\n" + String(o.bid || "")) || null;
    if (!bidE) throw new Error("no such bid");
    const ask = intent.body.side === "ask" ? intent.body : bidE.body, offer = ask === intent.body ? bidE.body : intent.body;
    const meter = priceFit(ask, offer);
    const price = o.price != null ? num(o.price, 0, 1e12) : (meter.deal != null ? meter.deal : (bidE.body.price ? bidE.body.price.amt : null));
    const had = ((s.touch.get(intent.key) || new Map()).get(k.id.pubHex) || {});
    if ((had.deals || []).includes(bidE.id)) throw new Error("already taken");
    if (intent.body.side === "ask" && (had.deals || []).length) throw new Error("this need is already taken");
    await settle(k).catch(() => {});
    const taken = intent.body.side === "offer" && bidE.body.cart ? await moveStock(k, intent, bidE.body.cart, -1) : [];
    await touchMine(k, intent, { accept: bidE.id, price, prog: "accepted", with: bidE.pub, deals: (had.deals || []).concat([bidE.id]).slice(-500),
      prices: Object.assign({}, had.prices || {}, price == null ? {} : { [bidE.id]: price }) });
    await fanProg(k, intent);
    const peer = { tid: bidE.body.from, pub: bidE.pub };
    await dealLaws(k, peer.tid, peer.pub);
    learn(k, intent.tf, bidE.body.offer ? (s.idx.get(keyOf(bidE.body.offer)) || bidE).tf : vecOf(bidE.body));
    const role = intent.body.side === "ask" ? "client" : "provider";
    const patch = { price, role };
    if (role === "client" && (intent.body.at || intent.body.route) && !intent.body.leg) Object.assign(patch, await handoff(k, bidE.id));
    const deal = await writeDeal(k, peer, intent, bidE, patch);
    if (k.pushClaim) k.pushClaim([...intent.path, TOUCH, k.id.pubHex], { pub: peer.pub, tid: peer.tid }).catch(() => {});
    if (intent.body.menu) pushShop(k, peer, taken.map((l) => l.section));
    if (taken.length) {
      const held = await heldAll(k);
      held[bidE.id] = { intent: intent.key, lines: taken };
      await k.local.set(["market", "held"], held).catch(() => {});
    }
    if (intent.body.side === "offer" && intent.body.kind === "goods") await book(k, intent, bidE, { price });
    const legs = [];
    if (intent.body.side === "offer" && intent.body.needs && bidE.body.at && intent.body.at) {
      for (const role of intent.body.needs) {
        legs.push(await post(k, {
          side: "ask", role, re: bidE.path, leg: role, code: !!bidE.body.at, title: role + " · " + (intent.body.title || "order"),
          route: { a: intent.body.at, b: bidE.body.at }, when: { from: Date.now(), to: Date.now() + 3 * 3.6e6 }, ttl: 6 * 3.6e6,
          price: bidE.body.fee ? { amt: bidE.body.fee, cur: (bidE.body.price && bidE.body.price.cur) || "HKD", per: "once", flex: 0.2 } : null,
        }));
      }
    }
    if (intent.body.leg && intent.body.re && intent.body.re.length === 4) {
      const client = s.idx.get(keyOf(intent.body.re));
      if (client) {
        const theirs = obj(await k.db.resolveJSON(theirDealPath(k, client.body.from, client.pub, client.id)).catch(() => null));
        if (theirs.drop) {
          await writeDeal(k, peer, intent, bidE, Object.assign({ drop: theirs.drop, note: theirs.note || "" },
            theirs.codeHash ? { codeHash: theirs.codeHash, codeRef: theirs.codeRef } : {}));
        }
      }
    }
    return { deal, legs };
  }
  async function step(k, p) {
    const o = obj(p);
    const pr = pairAt(k, o.key || o.re);
    const v = await dealView(k, pr.intent, pr.bidId);
    if (!v) throw new Error("no deal here");
    const status = String(o.step || "");
    if (!STEPS.includes(status) && status !== "cancelled") throw new Error("step: " + STEPS.join(" | ") + " | cancelled");
    const intent = pr.intent;
    const bidE = st(k).idx.get(intent.key + "\n" + v.bid);
    if ((status === "delivered" || (status === "done" && !v.proved)) && v.role === "provider" && v.needCode) {
      if (!o.code) throw new Error("ask the client for the hand-off code");
      if (!v.codeHash) {
        needSoon(k, theirDealPath(k, v.peer.tid, v.peer.pub, v.bid));
        throw new Error("the client's code has not reached you yet — try again in a moment");
      }
      if ((await codeHash(o.code, v.codeRef)) !== v.codeHash) throw new Error("wrong code");
    }
    const photo = thumbOf(o.photo);
    await writeDeal(k, v.peer, intent, bidE, Object.assign({ step: status }, (status === "delivered" || status === "done") && o.code ? { proof: "code" } : {}, photo ? { photo } : {}));
    if (v.role === "provider" && (status === "delivered" || status === "done")) finished(k, v);
    await touchMine(k, intent, Object.assign({ prog: status }, status === "done" || status === "cancelled"
      ? { done: status === "done" ? true : null, cancel: status === "cancelled" ? true : null, with: v.peer.pub } : {}));
    await fanProg(k, intent);
    if (intent.pub === k.id.pubHex && intent.body.kind === "goods" && intent.body.side === "offer") await book(k, intent, bidE, { step: status });
    if (status === "done" || status === "cancelled") await settle(k);
    return dealView(k, intent, v.bid);
  }
  async function rate(k, p) {
    const o = obj(p);
    const pr = pairAt(k, o.key || o.re);
    const intent = pr.intent;
    const v = await dealView(k, intent, pr.bidId);
    if (!v) throw new Error("rate only a deal you were in");
    const r = num(o.rate, 1, 5);
    if (r == null) throw new Error("rate 1–5");
    await touchMine(k, intent, { rate: Math.round(r), with: v.peer.pub, text: str(o.text, 300) || null, done: true });
    return dealView(k, intent, v.bid);
  }
  async function dealView(k, intent, bidId) {
    const s = st(k);
    const acc = bidId ? dealFor(s, intent, bidId) : dealOf(s, intent);
    if (!acc) return null;
    const bidE = s.idx.get(intent.key + "\n" + acc.bid);
    if (!bidE) return null;
    const me = k.id.pubHex;
    if (intent.pub !== me && bidE.pub !== me) return null;
    const peer = intent.pub === me ? { tid: bidE.body.from, pub: bidE.pub } : { tid: intent.body.from, pub: intent.pub };
    const mine = obj(await k.db.resolveJSON(dealPath(k, peer.tid, peer.pub, bidE.id)).catch(() => null));
    const theirs = obj(await k.db.resolveJSON(theirDealPath(k, peer.tid, peer.pub, bidE.id)).catch(() => null));
    const rank = (x) => (x === "cancelled" ? -1 : STEPS.indexOf(x));
    const steps = [mine.step, theirs.step].filter(Boolean);
    const cancelled = steps.includes("cancelled");
    const newer = (Number(theirs.ts) || 0) >= (Number(mine.ts) || 0) ? theirs : mine;
    const older = newer === mine ? theirs : mine;
    const forward = steps.slice().sort((a, b) => rank(b) - rank(a))[0] || "accepted";
    const stepNow = cancelled ? "cancelled" : (newer.step && older.step && rank(newer.step) >= 0 && rank(newer.step) < rank(older.step) ? newer.step : forward);
    const map = s.touch.get(intent.key) || new Map();
    const imps = await impsOf(k, [intent, bidE]);
    const role = intent.pub === me ? (intent.body.side === "ask" ? "client" : "provider") : (intent.body.side === "ask" ? "provider" : "client");
    const hashFrom = role === "provider" ? (theirs.codeHash ? theirs : mine.codeHash ? mine : null) : null;
    const code = role === "client" && mine.codeHash ? await k.local.get(["market", "code", mine.codeRef || bidE.id]).catch(() => null) : null;
    return {
      key: bidE.key.split("\n").join("/"), intentKey: intent.key.split("\n").join("/"), bid: acc.bid, price: acc.price, peer, role,
      step: stepNow, mine: mine.step || "", theirs: theirs.step || "",
      needCode: role === "provider" && (!!hashFrom || codeDue(intent, bidE)), proved: mine.proof === "code", codeHash: hashFrom ? hashFrom.codeHash : "", codeRef: hashFrom ? hashFrom.codeRef : "", code: code || "",
      drop: mine.drop || theirs.drop || null, note: mine.note || theirs.note || "", photo: mine.photo || theirs.photo || "",
      changes: str(mine.changes || theirs.changes || "", 500), dispute: str(mine.dispute || theirs.dispute || "", 500),
      rated: { me: (map.get(me) || {}).rate || 0, them: (map.get(peer.pub) || {}).rate || 0 },
      intent: cardOf(k, intent, imps, true), answer: cardOf(k, bidE, imps, true), ts: acc.ts,
    };
  }
  async function deals(k) {
    const s = st(k);
    const me = k.id.pubHex;
    const out = [];
    await settle(k).catch(() => {});
    for (const [pk, map] of s.touch) {
      const p = s.idx.get(pk);
      if (!p) continue;
      const acc = map.get(p.pub);
      if (!acc || !acc.deals) continue;
      for (const id of acc.deals) {
        const bidE = s.idx.get(pk + "\n" + id);
        if (!bidE || (p.pub !== me && bidE.pub !== me)) continue;
        const v = await dealView(k, p, id);
        if (v) out.push(v);
      }
    }
    return out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }
  async function say(k, p) {
    const o = obj(p);
    const pr = pairAt(k, o.key || o.re);
    const v = await dealView(k, pr.intent, pr.bidId);
    if (!v) throw new Error("no deal here");
    const path = [...dealPath(k, v.peer.tid, v.peer.pub, v.bid), MSG];
    return k.post(path, str(o.text, 2000), { pub: v.peer.pub, tid: v.peer.tid });
  }
  async function talk(k, p) {
    const o = obj(p);
    const pr = pairAt(k, o.key || o.re);
    const v = await dealView(k, pr.intent, pr.bidId);
    if (!v) return [];
    const mine = await k.feed([...dealPath(k, v.peer.tid, v.peer.pub, v.bid), MSG]).catch(() => []);
    const theirs = await k.feed([...theirDealPath(k, v.peer.tid, v.peer.pub, v.bid), MSG]).catch(() => []);
    return mine.map((m) => Object.assign(m, { me: true })).concat(theirs.map((m) => Object.assign(m, { me: false })))
      .sort((a, b) => a.ts - b.ts);
  }
  /** Name my own price back on an answer to my intent; they answer again to take it. */
  async function counter(k, p) {
    const o = obj(p);
    const e = entryAt(k, o.re);
    if (e.pub !== k.id.pubHex) throw new Error("only the author counters");
    const bidE = st(k).idx.get(e.key + "\n" + String(o.bid || ""));
    if (!bidE) throw new Error("no such bid");
    const n = num(o.price, 0, 1e12);
    if (n == null) throw new Error("counter with a price");
    const had = (st(k).touch.get(e.key) || new Map()).get(k.id.pubHex) || {};
    await touchMine(k, e, { counters: Object.assign({}, had.counters, { [bidE.id]: +n.toFixed(2) }) });
    if (k.pushClaim) k.pushClaim([...e.path, TOUCH, k.id.pubHex], { pub: bidE.pub, tid: bidE.body.from }).catch(() => {});
    return true;
  }
  /** My answers out there — orders, offers, quotes — and where each stands with its author. */
  async function sent(k) {
    const s = st(k);
    const now = Date.now();
    const out = [];
    for (const key of s.byAuthor.get(k.id.pubHex) || []) {
      const c = s.idx.get(key), e = c && c.parent && s.idx.get(c.parent);
      if (!e) continue;
      const t = (s.touch.get(e.key) || new Map()).get(e.pub) || {};
      const counter = t.counters && t.counters[c.id] != null ? t.counters[c.id] : null;
      const state = (t.deals || []).includes(c.id) ? "deal" : (t.no || []).includes(c.id) ? "declined" : counter != null ? "countered" : live(e, now) ? "open" : "closed";
      out.push({ e, c, state, counter });
    }
    const imps = await impsOf(k, out.flatMap((x) => [x.e, x.c]));
    return out.sort((a, b) => b.c.ts - a.c.ts)
      .map((x) => ({ intent: cardOf(k, x.e, imps), answer: cardOf(k, x.c, imps, true), state: x.state, counter: x.counter }));
  }
  /** Requests for quote I could answer: goods asks naming one of my offers, or fitting my goods. */
  async function rfq(k) {
    const s = st(k);
    const off = await hiddenSet(k);
    const me = k.id.pubHex;
    const now = Date.now();
    const mine = [...(s.byAuthor.get(me) || [])].map((x) => s.idx.get(x))
      .filter((e) => e && !e.parent && live(e, now) && e.body.side === "offer" && e.body.kind === "goods").sort((a, b) => b.ts - a.ts);
    const keys = new Set(mine.map((e) => e.key));
    const hits = new Map();
    for (const e of s.idx.values()) {
      if (!e.parent && e.pub !== me && !off.has(e.pub) && e.body.side === "ask" && e.body.kind === "goods" && live(e, now) && e.body.re && keys.has(keyOf(e.body.re))) hits.set(e.key, e);
    }
    for (const o of mine.slice(0, 10)) {
      for (const h of await matchFor(k, o, { limit: 30 })) {
        const e = s.idx.get(keyOf(toSegs(h.card.key)));
        if (e && e.body.kind === "goods") hits.set(e.key, e);
      }
    }
    const list = [...hits.values()].sort((a, b) => b.ts - a.ts);
    const imps = await impsOf(k, list);
    return list.map((e) => Object.assign(cardOf(k, e, imps), {
      quoted: [...(s.kids.get(e.key) || [])].some((x) => (s.idx.get(x) || {}).pub === me), deal: dealOf(s, e),
    }));
  }

  // ---- talk before a deal ---------------------------------------------------------------------
  // A question before buying rides the private lane a deal would, filed under the intent's own id.
  async function chat(k, p) {
    const o = obj(p);
    const e = entryAt(k, o.key);
    const to = obj(o.to);
    const peer = e.pub === k.id.pubHex ? { pub: String(to.pub || "").toLowerCase(), tid: str(to.tid, 80) } : { pub: e.pub, tid: e.body.from };
    if (!PUB_RE.test(peer.pub) || peer.pub === k.id.pubHex || !peer.tid) throw new Error("chat with whom?");
    await dealLaws(k, peer.tid, peer.pub);
    return k.post([...dealPath(k, peer.tid, peer.pub, e.id), MSG], str(o.text, 2000), peer);
  }
  /** Threads on one intent: mine with its author, or — on my own — every person who wrote. */
  async function chats(k, p) {
    const e = entryAt(k, obj(p).key || p);
    const me = k.id;
    const has = async (segs) => (await k.ledger.childrenOf([...segs, MSG])).length > 0;
    const peers = new Map();
    if (e.pub !== me.pubHex) peers.set(e.pub, e.body.from);
    else {
      for (const tid of await k.ledger.childrenOf(["profile"])) {
        for (const pub of await k.ledger.childrenOf(["profile", tid])) {
          if (pub !== me.pubHex && PUB_RE.test(pub) && await has(theirDealPath(k, tid, pub, e.id))) peers.set(pub, tid);
        }
      }
      const home = [...k.trust.profileHome(), window.LT.TO_SEG || "to"];
      for (const tid of await k.ledger.childrenOf(home)) {
        for (const pub of await k.ledger.childrenOf([...home, tid])) if (PUB_RE.test(pub) && await has(dealPath(k, tid, pub, e.id))) peers.set(pub, tid);
      }
    }
    const out = [];
    for (const [pub, tid] of peers) {
      const mine = await k.feed([...dealPath(k, tid, pub, e.id), MSG]).catch(() => []);
      const theirs = await k.feed([...theirDealPath(k, tid, pub, e.id), MSG]).catch(() => []);
      const msgs = mine.map((m) => Object.assign(m, { me: true })).concat(theirs.map((m) => Object.assign(m, { me: false }))).sort((a, b) => a.ts - b.ts);
      if (msgs.length || e.pub !== me.pubHex) out.push({ peer: { pub, tid }, msgs, last: msgs.length ? msgs[msgs.length - 1].ts : 0 });
    }
    return out.sort((a, b) => b.last - a.last);
  }

  // ---- stock ----------------------------------------------------------------------------------
  // Counted stock lives where the goods are defined: my shop sections for a menu, the listing's
  // own body otherwise. An accept takes it, a cancelled deal gives it back, one move at a time.
  async function heldAll(k) { return obj(await k.local.get(["market", "held"]).catch(() => null)); }
  function moveStock(k, e0, lines, sign) {
    const s = st(k);
    const run = async () => {
      const e = s.idx.get(e0.key) || e0;
      const shop = !!e.body.menu;
      const secs = shop ? await shopSections(k, k.id.traceid, k.id.pubHex) : sectionsOf(e.body);
      const cart = (lines || []).map((l) => ({ section: l.section, item: l.item, sku: l.sku, qty: l.qty }));
      if (!secs || !cart.length) return [];
      const short = sign < 0 ? priceCart(secs, cart).short : [];
      if (short.length) throw new Error(short[0].name + (short[0].left ? ": only " + short[0].left + " left" : ": out of stock"));
      const moved = [], touched = new Set();
      for (const l of cart) {
        const sec = secs.find((x) => x.id === l.section);
        const it = sec && sec.items.find((x) => x.id === l.item);
        const at = it && (it.axes && it.axes.length ? (it.skus || []).find((x) => x.id === l.sku) : it);
        if (!at || at.stock == null) continue;
        at.stock = Math.max(0, at.stock + sign * l.qty);
        moved.push(l);
        touched.add(sec);
      }
      if (!moved.length) return moved;
      if (shop) {
        for (const sec of touched) await k.db.writeJSON([...shopRoot(k.id.traceid, k.id.pubHex), sec.id], sectionOf(sec));
        await refreshMenus(k);
      } else {
        const it = secs[0].items[0];
        await fileIntent(k, e.id, Object.assign({}, e.body, it.skus ? { skus: it.skus } : { stock: it.stock }));
      }
      return moved;
    };
    s.stockQ = (s.stockQ || Promise.resolve()).catch(() => {}).then(run);
    return s.stockQ;
  }
  /** Live offers carry a copy of my public menu; keep every copy the same as the shop. */
  async function refreshMenus(k) {
    const s = st(k);
    const now = Date.now();
    const menu = menuOf(await shopSections(k, k.id.traceid, k.id.pubHex));
    for (const key of [...(s.byAuthor.get(k.id.pubHex) || [])]) {
      const e = s.idx.get(key);
      if (!e || e.parent || !e.body.menu || !live(e, now) || JSON.stringify(e.body.menu) === JSON.stringify(menu)) continue;
      const b = Object.assign({}, e.body);
      if (menu) b.menu = menu; else delete b.menu;
      await fileIntent(k, e.id, b);
    }
  }
  /** Stock an order took comes back once its deal is cancelled, by either side; a done deal keeps it. */
  function settle(k) {
    const s = st(k);
    if (s.settling) return s.settling;
    s.settling = (async () => {
      const held = await heldAll(k);
      let dirty = false;
      for (const [id, h] of Object.entries(held)) {
        const e = s.idx.get(keyOf(toSegs(h.intent)));
        const v = e && await dealView(k, e, id).catch(() => null);
        if (!v || (v.step !== "cancelled" && v.step !== "done")) continue;
        if (v.step === "cancelled") await moveStock(k, e, h.lines, 1);
        const bidE = s.idx.get(e.key + "\n" + id);
        if (bidE) await book(k, e, bidE, { step: v.step });
        delete held[id];
        dirty = true;
      }
      if (dirty) await k.local.set(["market", "held"], held).catch(() => {});
    })().finally(() => { s.settling = null; });
    return s.settling;
  }

  // ---- order book -----------------------------------------------------------------------------
  /** My shop's orders, one per accepted answer, synced only to those a key made my staff. */
  async function book(k, intent, bidE, patch) {
    const base = ["profile", k.id.traceid, k.id.pubHex, ORDERS];
    const scope = await k.trust.pathTagsFor(base).catch(() => null);
    if (!(scope && scope.at === keyOf(base))) await k.trust.setPathTags(base, ORDERS_LAW);
    const path = [...base, bidE.id];
    const cur = obj(await k.db.resolveJSON(path).catch(() => null));
    const q = priceCart(sectionsOf(intent.body) || [], bidE.body.cart || []);
    await k.db.writeJSON(path, Object.assign({ intent: intent.path, bid: bidE.path, buyer: { pub: bidE.pub, tid: bidE.body.from },
      title: intent.body.title, lines: q.lines, cur: q.cur, step: "accepted" }, cur, patch, { ts: Date.now() }));
  }
  const ACTS = new Set(["accept", "decline", "step", "cancel"]);
  function ordersOf(tid, pub) { return ["profile", tid, pub, ORDERS]; }
  async function claimJSON(k, segs, pub) {
    const rec = await k.db.claimOf(segs, pub).catch(() => null);
    if (!rec || !rec.hash) return null;
    const b = await k.blobs.getJSON(rec.hash).catch(() => null);
    if (!b) needSoon(k, segs);
    return b && Object.assign(obj(b), { at: rec.ts });
  }
  /** What my key lets me do in a store I work for. */
  async function keyIn(k, owner, segs, can) {
    const need = { on: [segs.join("/")] };
    if (can) need.can = [can];
    const r = await k.call("key.check", { pub: k.id.pubHex, need, anchors: [owner] }).catch(() => null);
    return r && r.ok ? r : { ok: false, why: (r && r.why) || "no key" };
  }
  /** Only the owner's device moves an order; a key.write here is a request, not the act. */
  async function act(k, p) {
    const o = obj(p);
    const owner = String(o.pub || "").toLowerCase(), tid = str(o.tid, 80), id = String(o.id || "");
    if (!PUB_RE.test(owner) || !tid || !isId(id)) throw new Error("act on which order?");
    if (!ACTS.has(o.act)) throw new Error("act: accept | decline | step | cancel");
    if (o.act === "step" && !STEPS.includes(o.step)) throw new Error("step: " + STEPS.join(" | "));
    const base = ordersOf(tid, owner);
    const path = [...base, id, "act", k.id.pubHex];
    const body = { act: o.act, ts: Date.now() };
    if (o.act === "step") body.step = o.step;
    if (o.code) body.code = str(o.code, 12);
    await k.call("key.write", { path, json: body });
    st(k).pend.set(keyOf(path), { pub: owner, tid, at: Date.now() });
    emit(k, "order", keyOf([...base, id]));
    return { id, act: o.act, step: body.step || "", ts: body.ts };
  }
  function onAct(k, segs, pub) {
    const s = st(k);
    s.actQ = (s.actQ || Promise.resolve()).then(() => runAct(k, segs, pub)).catch((e) => console.warn("market act", e.message || e));
    return s.actQ;
  }
  async function runAct(k, segs, pub) {
    const s = st(k);
    await s.ready;
    const me = k.id.pubHex, id = segs[4], who = String(pub || "").toLowerCase();
    const b = await k.db.resolveJSON(segs).catch(() => null);
    const w = await k.call("key.whose", { path: segs }).catch(() => null);
    if (!b || !ACTS.has(b.act) || !w || w.by !== who) {
      const rec = await k.db.claimOf(segs, who).catch(() => null);
      if (rec && rec.hash && !(await k.blobs.getJSON(rec.hash).catch(() => null))) needSoon(k, segs);
      return;
    }
    const ts = Number(b.ts) || 0;
    const done = obj(await k.local.get(["market", "acted"]).catch(() => null));
    const tag = id + "|" + who;
    if ((done[tag] || 0) >= ts) return;
    const bidE = s.idx.get(s.byId.get(id) || "");
    if (!bidE) { s.actLater.set(id, { segs, pub: who }); return; }
    done[tag] = ts;
    await k.local.set(["market", "acted"], done).catch(() => {});
    let err = "";
    try {
      const intent = bidE.parent && s.idx.get(bidE.parent);
      if (!intent || intent.pub !== me) throw new Error("no such order here");
      if (b.act === "accept") await accept(k, { re: intent.key, bid: id });
      else if (b.act === "decline") await decline(k, { re: intent.key, bid: id });
      else await step(k, { key: bidE.key, step: b.act === "cancel" ? "cancelled" : b.step, code: b.code });
    } catch (e) { err = str(e.message || e, 200); }
    const ack = [...segs.slice(0, 6), me];
    await k.db.writeJSON(ack, Object.assign({ by: who, ts, act: b.act, ok: !err }, err ? { err } : {}));
    const to = { pub: who, tid: str(w.byTid, 80) };
    if (k.pushClaim && to.tid) for (const path of [ack, segs.slice(0, 5)]) k.pushClaim(path, to).catch(() => {});
    if (!err && b.act === "accept" && to.tid) pushShop(k, to);
    emit(k, "order", keyOf(segs.slice(0, 5)));
  }
  /** Stock an order just moved reaches those who watch it now, not next round. */
  async function pushShop(k, to, ids) {
    if (!k.pushClaim) return;
    const root = shopRoot(k.id.traceid, k.id.pubHex);
    for (const id of new Set(ids || await k.ledger.childrenOf(root).catch(() => []))) k.pushClaim([...root, id], to).catch(() => {});
  }
  /** Requests that reached my order book while this device was away. */
  async function scanActs(k) {
    const me = k.id.pubHex, base = ordersOf(k.id.traceid, me);
    for (const id of await k.ledger.childrenOf(base).catch(() => [])) {
      for (const pub of await k.ledger.childrenOf([...base, id, "act"]).catch(() => [])) {
        if (pub !== me && PUB_RE.test(pub)) {
          const segs = [...base, id, "act", pub];
          const rec = await k.db.claimOf(segs, pub).catch(() => null);
          whenReady(k, segs, pub, rec, () => onAct(k, segs, pub));
        }
      }
    }
  }
  /** A store I work for, as my key lets me see it: its sections, its orders, answers waiting on it. */
  async function work(k, p) {
    const o = obj(p);
    const s = st(k);
    const owner = String(o.pub || "").toLowerCase(), tid = str(o.tid, 80);
    if (!PUB_RE.test(owner) || !tid) throw new Error("work for whom?");
    const base = ordersOf(tid, owner);
    const r = await keyIn(k, owner, base);
    const out = { ok: r.ok, why: r.why || "", role: r.role || "", can: r.ok ? r.can || [] : [], exp: r.exp || 0, sections: [], orders: [], waiting: [] };
    if (!r.ok) return out;
    out.sections = await shopSections(k, tid, owner);
    const me = k.id.pubHex;
    const asked = async (id) => {
      const mine = await claimJSON(k, [...base, id, "act", me], me);
      if (!mine) return {};
      const ack = await claimJSON(k, [...base, id, "act", owner], owner);
      const answered = ack && ack.by === me && ack.ts === mine.ts;
      return answered ? (ack.ok ? {} : { err: ack.err || "refused" }) : { pending: mine.act === "step" ? mine.step : mine.act };
    };
    const booked = new Set();
    for (const id of await k.ledger.childrenOf(base).catch(() => [])) {
      const row = await claimJSON(k, [...base, id], owner);
      if (!row || !row.bid) continue;
      booked.add(id);
      const bidE = s.idx.get(s.byId.get(id) || "");
      out.orders.push(Object.assign({ id, key: bidE ? bidE.key.split("\n").join("/") : "" }, row, await asked(id)));
    }
    out.orders.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const now = Date.now();
    for (const key of s.byAuthor.get(owner) || []) {
      const e = s.idx.get(key);
      if (!e || e.parent || !live(e, now) || e.body.side !== "offer" || e.body.kind !== "goods") continue;
      for (const c of openKids(s, e, (s.touch.get(e.key) || new Map()).get(owner) || {})) {
        if (c.pub === owner || booked.has(c.id)) continue;
        out.waiting.push(Object.assign({ intent: cardOf(k, e, null), answer: cardOf(k, c, null, true) }, await asked(c.id)));
      }
    }
    return out;
  }

  // ---- work ---------------------------------------------------------------------------------
  // On duty: a provider's standing offers live on the square for as long as the shift does, one
  // per role, renewed before they lapse. Where the device actually is stays on the device — the
  // square sees the working area, never the live dot. Jobs are asks scored from that dot. Nobody
  // dispatches: a runner's own rules take jobs, an asker's own rules take a runner.
  const SPEED = { carry: 18, ride: 28, do: 15, fix: 20 };
  const DUTY_TTL = 3 * 3.6e6;
  const DUTY_ROLES = 5;
  const AUTO_GAP_MS = 3000;
  const OFFER_MS = 45000;
  const SEEN_MAX = 3000;
  const DRIFT_KM = 1.5;
  const DAY_MS = 86400000;
  const STACK_TOP = 12;
  const RATE0 = { amt: 6, per: "km", base: 15, min: 25, cur: "HKD", flex: 0.2 };
  function dutyOf(s) {
    return Object.assign({ on: false, roles: ["carry"], title: "", text: "", area: null, rate: Object.assign({}, RATE0), rates: {},
      cap: 3, auto: { on: false, minFare: 0, maxPickupKm: 3 }, offers: {}, since: 0 }, s.duty || {});
  }
  function rateOf(v) {
    const r = obj(v), out = {};
    for (const f of ["amt", "base", "min"]) { const n = num(r[f], 0, 1e9); if (n != null) out[f] = n; }
    const flex = num(r.flex, 0, 1);
    if (flex != null) out.flex = flex;
    if (PER.has(r.per)) out.per = r.per;
    if (r.cur) out.cur = str(r.cur, 8).toUpperCase();
    return out;
  }
  function rateFor(d, role) { return Object.assign({}, d.rate, obj(obj(d.rates)[role])); }
  function roleOf(b) { return b.role || (b.roles && b.roles[0] && b.roles[0].role) || ""; }
  function isWork(b) { return b.kind !== "goods" && !b.cart && !b.menu; }
  /** One duty change at a time: toggles and renewals queue instead of racing each other. */
  function serial(k, fn) {
    const s = st(k);
    const run = (s.dutyQ || Promise.resolve()).then(fn, fn);
    s.dutyQ = run.catch(() => {});
    return run;
  }
  /** The runner's own list of what they do learns from use: a glance at demand < a shift < a job < a job done. */
  function bumpRole(k, role, w, who) {
    if (role && k.call) Promise.resolve().then(() => k.call("trend.bump", { ns: "role", token: role, w, who })).catch(() => {});
  }
  function seenAt(s, id) {
    if (!s.seenAt) s.seenAt = new Map();
    const at = s.seenAt.get(id);
    if (at) return { at, fresh: false };
    s.seenAt.set(id, Date.now());
    if (s.seenAt.size > SEEN_MAX) s.seenAt.delete(s.seenAt.keys().next().value);
    return { at: Date.now(), fresh: true };
  }
  const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); };
  async function onlineLog(k) { return obj(await k.local.get(["market", "online"]).catch(() => null)); }
  async function addOnline(k, ms) {
    if (!(ms > 0)) return;
    const log = await onlineLog(k);
    const day = dayKey(Date.now());
    log[day] = (log[day] || 0) + ms;
    await k.local.set(["market", "online"], Object.fromEntries(Object.entries(log).slice(-14))).catch(() => {});
  }
  async function saveDuty(k) { await k.local.set(["market", "duty"], st(k).duty).catch(() => {}); }
  function dutyBody(k, d, role) {
    const area = d.area && !d.area.follow ? d.area : st(k).here;
    return {
      side: "offer", kind: "work", role, words: [role], title: (d.title ? d.title + " · " : "") + role, text: d.text || "", ttl: DUTY_TTL,
      at: area ? { lat: area.lat, lng: area.lng, label: area.label || "" } : undefined, r: area ? (d.area && d.area.r) || 5 : undefined,
      price: rateFor(d, role), cap: d.cap,
    };
  }
  function duty(k, p) { return serial(k, () => dutyNow(k, p)); }
  async function dutyNow(k, p) {
    const s = st(k);
    const prev = dutyOf(s);
    const o = obj(p);
    const d = dutyOf({ duty: Object.assign({}, prev, o, { offers: prev.offers, since: prev.since }) });
    d.on = !!d.on;
    d.roles = [...new Set((Array.isArray(d.roles) ? d.roles : [d.roles]).map((x) => str(x, 24).toLowerCase()).filter(Boolean))].slice(0, DUTY_ROLES);
    if (!d.roles.length) d.roles = prev.roles.length ? prev.roles.slice() : ["carry"];
    if (o.area === null) d.area = null;
    else if (o.area) {
      const a = obj(o.area), g = geoOf(a, false), r = num(a.r, 0.2, 500) || 5;
      d.area = a.follow || !g ? { follow: true, r } : Object.assign(g, { r });
    }
    d.auto = Object.assign({}, prev.auto, obj(o.auto));
    d.auto.on = !!d.auto.on;
    d.auto.minFare = num(d.auto.minFare, 0, 1e9) || 0;
    d.auto.maxPickupKm = num(d.auto.maxPickupKm, 0.1, 500) || 3;
    d.rate = Object.assign({}, prev.rate, rateOf(o.rate));
    d.rates = Object.assign({}, prev.rates);
    for (const [r, v] of Object.entries(obj(o.rates))) {
      const role = str(r, 24).toLowerCase(), x = rateOf(v);
      if (Object.keys(x).length) d.rates[role] = x; else delete d.rates[role];
    }
    d.cap = Math.round(num(d.cap, 1, 12) || 1);
    d.title = str(d.title, 80);
    d.text = para(d.text, 400);
    const shape = (x) => JSON.stringify([x.roles, x.area, x.title, x.text, x.cap, x.roles.map((r) => rateFor(x, r))]);
    if (!d.on || shape(d) !== shape(prev)) {
      for (const key of Object.values(prev.offers || {})) await close(k, { key }).catch(() => {});
      d.offers = {};
    }
    if (d.on) {
      if (!prev.on) d.since = Date.now();
      for (const role of d.roles) if (!d.offers[role]) d.offers[role] = (await post(k, dutyBody(k, d, role))).key;
    } else {
      if (prev.on) await addOnline(k, Date.now() - (prev.since || Date.now()));
      d.since = 0;
    }
    for (const r of d.on && !prev.on ? d.roles : d.roles.filter((x) => !prev.roles.includes(x))) bumpRole(k, r, 1);
    s.duty = d;
    await saveDuty(k);
    return d;
  }
  /** Keep a shift's offers alive: re-post any within the last quarter of their life, or left behind as I move. */
  function renewDuty(k) { return serial(k, () => renewNow(k)); }
  async function renewNow(k) {
    const s = st(k);
    const d = dutyOf(s);
    if (!d.on) return;
    const follow = !d.area || d.area.follow;
    let dirty = false;
    for (const role of d.roles) {
      const e = d.offers[role] && s.idx.get(keyOf(toSegs(d.offers[role])));
      const drift = follow && e && s.here && (!e.body.at || km(e.body.at, s.here) > DRIFT_KM);
      if (e && !drift && e.body.exp - Date.now() > DUTY_TTL / 4) continue;
      if (e) await close(k, { key: e.key }).catch(() => {});
      d.offers[role] = (await post(k, dutyBody(k, d, role))).key;
      dirty = true;
    }
    if (dirty) { s.duty = d; await saveDuty(k); }
  }
  function setHere(k, p) {
    const g = geoOf(p, false);
    if (!g) return false;
    const s = st(k);
    s.here = g;
    const d = dutyOf(s);
    if (d.on && (!d.area || d.area.follow) && !s.driftT) s.driftT = unref(setTimeout(() => { s.driftT = 0; renewDuty(k).catch(() => {}); }, 5000));
    return true;
  }
  function pickupOf(b) { return b.route ? b.route.a : b.at || null; }
  function dropOf(b) { return b.route ? b.route.b : null; }
  /** What one job is worth to me from where I stand: fare, distances, minutes, pay per km. */
  function jobMetrics(s, role, e, fit) {
    const here = s.here;
    const pick = pickupOf(e.body), drop = dropOf(e.body);
    const pickupKm = here && pick ? km(here, pick) : null;
    const tripKm = pick && drop ? km(pick, drop) : 0;
    const fare = fit.price.deal != null ? fit.price.deal : (e.body.price ? amountOf(e.body.price, { km: Math.max(1, tripKm), hours: 1, qty: e.body.qty || 1 }) : null);
    const minutes = Math.round(((pickupKm || 0) + tripKm) / (SPEED[role] || 15) * 60 + 5);
    const perKm = fare != null && pickupKm != null ? fare / Math.max(0.5, pickupKm + tripKm) : null;
    return { pickupKm: pickupKm == null ? null : +pickupKm.toFixed(2), tripKm: +tripKm.toFixed(2), fare: fare == null ? null : +fare.toFixed(2), minutes,
      perKm: perKm == null ? null : +perKm.toFixed(2), perHour: fare != null ? +(fare / minutes * 60).toFixed(1) : null, pickup: pick, drop };
  }
  function fitsRules(d, m) {
    const a = d.auto || {};
    return m.fare != null && m.fare >= (Number(a.minFare) || 0) && (m.pickupKm == null || m.pickupKm <= (Number(a.maxPickupKm) || 3));
  }
  function myBid(s, me, e) {
    for (const kid of s.kids.get(e.key) || []) { const c = s.idx.get(kid); if (c && c.pub === me) return c; }
    return null;
  }
  function pathKm(pts) { let t = 0; for (let i = 1; i < pts.length; i++) t += km(pts[i - 1], pts[i]); return t; }
  /** The cheapest way to slot a pickup, and its drop after it, into a run that starts at run[0]. */
  function slotKm(run, pick, drop) {
    let best = Infinity;
    for (let i = 1; i <= run.length; i++) {
      const a = run.slice(0, i).concat([pick], run.slice(i));
      if (!drop) { best = Math.min(best, pathKm(a)); continue; }
      for (let j = i + 1; j <= a.length; j++) best = Math.min(best, pathKm(a.slice(0, j).concat([drop], a.slice(j))));
    }
    return best - pathKm(run);
  }
  /** Stacks: a job that rides along my live run, or two open jobs that share most of one route. */
  function stackUp(list, here, run) {
    const at = (h) => h.job.pickup;
    const placed = list.filter((h) => at(h));
    if (run.length) {
      const path = [here || run[0]].concat(run);
      const end = path[path.length - 1];
      for (const h of placed) {
        const add = slotKm(path, at(h), h.job.drop);
        h.job.addKm = +add.toFixed(2);
        if (add < 0.6 * slotKm([end], at(h), h.job.drop)) h.job.onWay = true;
      }
    }
    if (!here) return;
    const top = placed.slice(0, STACK_TOP);
    for (const a of top) {
      const soloA = slotKm([here], at(a), a.job.drop);
      for (const b of top) {
        if (a === b || a.job.fare == null || b.job.fare == null) continue;
        const both = soloA + slotKm([here, at(a)].concat(a.job.drop ? [a.job.drop] : []), at(b), b.job.drop);
        const apart = soloA + km(a.job.drop || at(a), at(b)) + (b.job.drop ? km(at(b), b.job.drop) : 0);
        if (both > 0.8 * apart) continue;
        const fare = +(a.job.fare + b.job.fare).toFixed(2);
        const perKm = +(fare / Math.max(0.5, both)).toFixed(2);
        if (!a.stack || a.stack.perKm < perKm) a.stack = { key: b.card.key, title: b.card.title, fare, km: +both.toFixed(2), saveKm: +(apart - both).toFixed(2), perKm };
      }
    }
  }
  async function jobs(k, p) {
    const s = st(k);
    const o = obj(p);
    if (o.at) s.here = geoOf(o.at, false) || s.here;
    const d = dutyOf(s);
    const me = k.id.pubHex;
    const seen = new Map();
    for (const role of d.roles) {
      const body = dutyBody(k, d, role);
      if (s.here) body.at = Object.assign({}, s.here);
      const q = draftOf(k, body, "offer");
      for (const h of await matchFor(k, q, { limit: 80 })) {
        const e = s.idx.get(keyOf(toSegs(h.card.key)));
        if (!e || !isWork(e.body) || dealOf(s, e) || (s.skip && s.skip.has(e.id))) continue;
        const m = jobMetrics(s, role, e, h.fit);
        if (d.auto && d.auto.maxPickupKm && m.pickupKm != null && m.pickupKm > Math.max(d.auto.maxPickupKm * 3, 10)) continue;
        const prev = seen.get(h.card.key);
        if (!prev || prev.fit.score < h.fit.score) seen.set(h.card.key, Object.assign(h, { role, job: m, e }));
      }
    }
    const now = Date.now();
    const list = [...seen.values()].map((h) => {
      const t = seenAt(s, h.e.id);
      if (t.fresh) bumpRole(k, roleOf(h.e.body) || h.role, 0.2, h.e.pub);
      const mine = myBid(s, me, h.e);
      if (mine) h.sent = { key: mine.key.split("\n").join("/"), id: mine.id, ts: mine.ts, price: mine.body.price || null };
      h.seenAt = t.at;
      h.offerUntil = !mine && now - h.e.ts < 10 * 60000 ? t.at + OFFER_MS : 0;
      h.fits = fitsRules(d, h.job);
      delete h.e;
      return h;
    });
    const sort = o.sort || "best";
    const val = (h) => h.fit.score * (h.job.perHour != null ? Math.log2(2 + h.job.perHour / 20) : 1) / (1 + (h.job.pickupKm || 0) / 4);
    if (sort === "near") list.sort((a, b) => (a.job.pickupKm == null ? 1e9 : a.job.pickupKm) - (b.job.pickupKm == null ? 1e9 : b.job.pickupKm));
    else if (sort === "pay") list.sort((a, b) => (b.job.fare || 0) - (a.job.fare || 0));
    else list.sort((a, b) => val(b) - val(a));
    const run = (await stops(k, {})).map((x) => x.at).filter(Boolean);
    stackUp(list.filter((h) => !h.sent), s.here, run);
    return list.slice(0, Math.max(1, Math.min(100, Number(o.limit) || 40)));
  }
  /** I take a job: answer the ask at the meter's price, name how soon. The live dot stays here. */
  async function take(k, p) {
    const s = st(k);
    const o = obj(p);
    const e = entryAt(k, o.key || o.re);
    if (e.parent || e.body.side !== "ask") throw new Error("take an ask");
    if (e.pub === k.id.pubHex) throw new Error("that is your own");
    const had = myBid(s, k.id.pubHex, e);
    if (had) return cardOf(k, had, null, true);
    if (dealOf(s, e)) throw new Error("already taken");
    const d = dutyOf(s);
    const want = roleOf(e.body);
    const role = str(o.role, 24).toLowerCase() || (d.roles.includes(want) ? want : d.roles[0]);
    const body = dutyBody(k, d, role);
    if (s.here) body.at = Object.assign({}, s.here);
    const q = draftOf(k, body, "offer");
    const x = fitOne(s, q, expand(s, q.tf), e);
    const m = jobMetrics(s, role, e, x || { price: priceFit(e.body, q.body) });
    const fare = num(o.fare, 0, 1e12) != null ? num(o.fare, 0, 1e12) : m.fare;
    const cur = (e.body.price && e.body.price.cur) || rateFor(d, role).cur || "HKD";
    const out = await bid(k, {
      re: e.key, role, price: fare == null ? null : { amt: fare, cur, per: "once", flex: 0 }, offer: d.offers[role] ? toSegs(d.offers[role]) : undefined,
      text: str(o.text, 300) || "on my way · ~" + m.minutes + " min", eta: m.minutes, agent: o.agent || undefined,
    });
    bumpRole(k, role, 3);
    return out;
  }
  /** Take back an answer the asker has not agreed to yet. */
  async function untake(k, p) {
    const s = st(k);
    const e = entryAt(k, obj(p).key || obj(p).re);
    const mine = myBid(s, k.id.pubHex, e);
    if (!mine) return false;
    if (dealFor(s, e, mine.id)) throw new Error("already agreed — cancel the deal instead");
    await close(k, { key: mine.key });
    return true;
  }
  async function skip(k, p) {
    const s = st(k);
    const o = obj(p);
    const e = entryAt(k, o.key || p);
    if (!s.skip) s.skip = new Set();
    if (o.undo) s.skip.delete(e.id); else s.skip.add(e.id);
    await k.local.set(["market", "skip"], [...s.skip].slice(-500)).catch(() => {});
    return !o.undo;
  }
  async function activeAsProvider(k) {
    return (await deals(k)).filter((v) => v.role === "provider" && v.step !== "done" && v.step !== "cancelled");
  }
  /**
   * Auto-take: the shift's own rules answer a fitting ask the moment it lands — at the meter's
   * price, within reach, never past capacity, one answer every few seconds at most.
   */
  async function autoTake(k, e) {
    const s = st(k);
    const d = dutyOf(s);
    if (!d.on || !d.auto || !d.auto.on || e.parent || e.body.side !== "ask" || e.pub === k.id.pubHex || !isWork(e.body)) return;
    if (Date.now() - e.ts > 10 * 60000 || dealOf(s, e) || myBid(s, k.id.pubHex, e) || (s.skip && s.skip.has(e.id))) return;
    if (s.autoAt && Date.now() - s.autoAt < AUTO_GAP_MS) return;
    if ((await activeAsProvider(k)).length >= (d.cap || 1)) return;
    for (const role of d.roles) {
      const body = dutyBody(k, d, role);
      if (s.here) body.at = Object.assign({}, s.here);
      const q = draftOf(k, body, "offer");
      const x = fitOne(s, q, expand(s, q.tf), e);
      if (!x) continue;
      const m = jobMetrics(s, role, e, x);
      if (!fitsRules(d, m)) continue;
      s.autoAt = Date.now();
      await take(k, { key: e.key, role, fare: m.fare });
      emit(k, "auto", e.key);
      return;
    }
  }
  /**
   * The asker's own dispatcher: an ask marked instant takes the first runner whose price sits
   * inside its band, unless that runner's ratings here are poor. The rule lives on this device.
   */
  async function autoAccept(k, c) {
    const s = st(k);
    const p = s.idx.get(c.parent);
    if (!p || p.pub !== k.id.pubHex || c.pub === k.id.pubHex || p.body.side !== "ask" || dealOf(s, p) || !live(p, Date.now())) return;
    const rule = obj(await k.local.get(["market", "instant", p.id]).catch(() => null));
    if (!rule.on) return;
    const rep = repOf(s, c.pub);
    if (rep.n >= 3 && rep.avg < (rule.minRate || 3)) return;
    const amt = c.body.price ? c.body.price.amt : null;
    const ceil = p.body.price ? amountOf(p.body.price, jobOf(p.body, c.body)) * (1 + p.body.price.flex) : null;
    if ((rule.max != null || ceil != null) && (amt == null || amt > Math.min(rule.max != null ? rule.max : Infinity, ceil != null ? ceil : Infinity))) return;
    if (!s.accepting) s.accepting = new Set();
    if (s.accepting.has(p.id)) return;
    s.accepting.add(p.id);
    try { await accept(k, { re: p.key, bid: c.id }); emit(k, "auto", p.key); }
    finally { s.accepting.delete(p.id); }
  }
  async function instant(k, p) {
    const o = obj(p);
    const s = st(k);
    const e = entryAt(k, o.key || o.re);
    if (e.pub !== k.id.pubHex || e.body.side !== "ask") throw new Error("only on my own ask");
    if (o.on == null) return obj(await k.local.get(["market", "instant", e.id]).catch(() => null));
    const rule = o.on ? { on: true, max: num(o.max, 0, 1e12), minRate: num(o.minRate, 1, 5) || 3 } : { on: false };
    await k.local.set(["market", "instant", e.id], rule);
    if (rule.on) {
      const kids = [...(s.kids.get(e.key) || [])].map((x) => s.idx.get(x)).filter(Boolean).sort((a, b) => a.ts - b.ts);
      for (const c of kids) { if (dealOf(s, e)) break; await autoAccept(k, c).catch(() => {}); }
    }
    return rule;
  }
  /** Answers waiting on my intents — direct bookings of my shift, offers on my asks. */
  /** Answers still waiting on an intent: not declined or taken, nor a countered one its author has answered again since. */
  function openKids(s, e, t) {
    const no = new Set((t.no || []).concat(t.deals || []));
    const all = [...(s.kids.get(e.key) || [])].map((x) => s.idx.get(x)).filter(Boolean);
    return all.filter((c) => !no.has(c.id) && !(t.counters && t.counters[c.id] != null && all.some((d) => d.pub === c.pub && d.ts > c.ts)));
  }
  async function inbox(k, p) {
    const s = st(k);
    const work = obj(p).kind === "work";
    const now = Date.now();
    const out = [];
    for (const key of s.byAuthor.get(k.id.pubHex) || []) {
      const e = s.idx.get(key);
      if (!e || e.parent || e.body.exp <= now || (e.body.side === "ask" && dealOf(s, e)) || (work && !isWork(e.body))) continue;
      for (const c of openKids(s, e, (s.touch.get(e.key) || new Map()).get(e.pub) || {})) if (!work || isWork(c.body)) out.push({ e, c });
    }
    const imps = await impsOf(k, out.flatMap((x) => [x.e, x.c]));
    return out.sort((a, b) => b.c.ts - a.c.ts).map(({ e, c }) => {
      const ask = e.body.side === "ask" ? e.body : c.body, offer = ask === e.body ? c.body : e.body;
      return { intent: cardOf(k, e, imps), answer: cardOf(k, c, imps, true), meter: priceFit(ask, offer) };
    });
  }
  async function decline(k, p) {
    const o = obj(p);
    const e = entryAt(k, o.re);
    if (e.pub !== k.id.pubHex) throw new Error("only the author declines");
    const cur = ((st(k).touch.get(e.key) || new Map()).get(e.pub) || {}).no || [];
    await touchMine(k, e, { no: [...new Set(cur.concat([String(o.bid || "")]))].filter(isId).slice(-200) });
    return true;
  }
  /**
   * The run: every pickup and drop of my live jobs as one ordered list from where I am. A drop
   * opens only after its pickup; the nearest open stop goes next.
   */
  async function stops(k, p) {
    const s = st(k);
    const o = obj(p);
    if (o.at) s.here = geoOf(o.at, false) || s.here;
    const open = [];
    for (const v of await activeAsProvider(k)) {
      const b = v.intent.side === "ask" ? v.intent : null;
      if (!b) continue;
      const pick = b.route ? b.route.a : b.at;
      const drop = v.drop || (b.route ? b.route.b : null);
      const picked = v.step === "underway" || v.step === "delivered";
      if (v.step === "delivered") continue;
      if (!picked && pick) open.push({ key: v.key, kind: "pickup", at: pick, deal: v, then: drop ? { key: v.key, kind: "drop", at: drop, deal: v } : null });
      else if (drop) open.push({ key: v.key, kind: "drop", at: drop, deal: v });
      else if (!picked) open.push({ key: v.key, kind: "work", at: pick || s.here, deal: v });
      else open.push({ key: v.key, kind: "finish", at: pick || s.here, deal: v });
    }
    const out = [];
    let cur = s.here;
    while (open.length) {
      let best = 0;
      if (cur) open.forEach((x, i) => { if (x.at && km(cur, x.at) < km(cur, open[best].at || cur)) best = i; });
      const x = open.splice(best, 1)[0];
      const d = cur && x.at ? km(cur, x.at) : null;
      const role = x.deal.answer.role || x.deal.intent.role || "do";
      out.push({ key: x.key, kind: x.kind, at: x.at, km: d == null ? null : +d.toFixed(2), min: d == null ? null : Math.round(d / (SPEED[role] || 15) * 60), role, deal: x.deal });
      if (x.at) cur = x.at;
      if (x.then) open.push(x.then);
    }
    return out;
  }
  /** The shift in numbers: today and the last seven days, by role, with time online. */
  async function today(k) {
    const now = Date.now();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const t0 = start.getTime(), w0 = t0 - 6 * DAY_MS;
    let done = 0, earned = 0, active = 0, cur = "", week = 0, weekDone = 0;
    const roles = new Map();
    const days = Array.from({ length: 7 }, (_, i) => ({ day: w0 + i * DAY_MS, earned: 0, done: 0 }));
    for (const v of await deals(k)) {
      if (v.role !== "provider") continue;
      cur = cur || (v.intent.price && v.intent.price.cur) || (v.answer.price && v.answer.price.cur) || "";
      if (v.step === "cancelled") continue;
      if (v.step !== "done" && v.step !== "delivered") { active++; continue; }
      const ts = v.ts || 0, amt = v.price || 0;
      if (ts >= t0) { done++; earned += amt; }
      if (ts < w0) continue;
      week += amt;
      weekDone++;
      const role = v.answer.role || v.intent.role || "do";
      const r = roles.get(role) || { role, done: 0, earned: 0 };
      r.done++;
      r.earned = +(r.earned + amt).toFixed(2);
      roles.set(role, r);
      const day = days[Math.min(6, Math.floor((ts - w0) / DAY_MS))];
      day.done++;
      day.earned = +(day.earned + amt).toFixed(2);
    }
    const d = dutyOf(st(k));
    const online = d.on ? now - (d.since || now) : 0;
    return {
      done, earned: +earned.toFixed(2), active, cur: cur || (d.rate && d.rate.cur) || "HKD", online,
      onlineToday: ((await onlineLog(k))[dayKey(now)] || 0) + online, week: +week.toFixed(2), weekDone,
      roles: [...roles.values()].sort((a, b) => b.earned - a.earned), days, rep: repOf(st(k), k.id.pubHex),
    };
  }
  /** Where the asks are around me, by role and by spot — local demand off this device's own copy of the square. */
  async function heat(k, p) {
    const s = st(k);
    const off = await hiddenSet(k);
    const o = obj(p);
    const at = geoOf(o.at, false) || s.here;
    const lim = num(o.km, 0.5, 500) || 10;
    const now = Date.now();
    const roles = new Map(), spots = new Map();
    let total = 0, remote = 0;
    for (const e of s.idx.values()) {
      if (!live(e, now) || e.body.side !== "ask" || !isWork(e.body) || e.pub === k.id.pubHex || off.has(e.pub) || dealOf(s, e)) continue;
      const g = pickupOf(e.body);
      if (!g) remote++;
      else if (at && km(at, g) > lim) continue;
      total++;
      const role = roleOf(e.body) || "do";
      roles.set(role, (roles.get(role) || 0) + 1);
      if (seenAt(s, e.id).fresh) bumpRole(k, role, 0.2, e.pub);
      if (!g) continue;
      const cell = geohash(g.lat, g.lng, 6);
      const x = spots.get(cell) || { lat: 0, lng: 0, n: 0, label: "" };
      x.lat += g.lat; x.lng += g.lng; x.n++; x.label = x.label || g.label || "";
      spots.set(cell, x);
    }
    return {
      total, remote, roles: [...roles].map(([role, n]) => ({ role, n })).sort((a, b) => b.n - a.n),
      spots: [...spots.values()].map((x) => {
        const g = { lat: +(x.lat / x.n).toFixed(4), lng: +(x.lng / x.n).toFixed(4) };
        return Object.assign(g, { n: x.n, label: x.label, km: at ? +km(at, g).toFixed(2) : null });
      }).sort((a, b) => b.n - a.n).slice(0, 12),
    };
  }
  /** A job I finished teaches my role list the most. */
  function finished(k, v) {
    const s = st(k);
    if (!s.fin) s.fin = new Set();
    if (s.fin.has(v.bid)) return;
    s.fin.add(v.bid);
    bumpRole(k, v.answer.role || v.intent.role, 5);
  }

  // ---- shop ---------------------------------------------------------------------------------
  function shopRoot(tid, pub) { return ["profile", tid, String(pub || "").toLowerCase(), SHOP]; }
  function keysMoved(k) {
    emit(k, "shop", "");
    menusSoon(k);
  }
  /** A claim can merge before the meta blob that carries its key. */
  function whenReady(k, segs, pub, rec, fn) {
    const need = rec && rec.hash ? [rec.hash, rec.meta].filter(Boolean) : [];
    if (!need.length || !k.blobs) { fn(); return; }
    const s = st(k);
    const id = keyOf(segs) + "\n" + String(pub || "").toLowerCase();
    const kick = async (left) => {
      let ready = true;
      for (const h of need) if (!(await k.blobs.has(h).catch(() => false))) ready = false;
      if (ready) { fn(); return; }
      if (left <= 0) return;
      needSoon(k, segs);
      if (!s.blobT) s.blobT = new Map();
      clearTimeout(s.blobT.get(id));
      s.blobT.set(id, unref(setTimeout(() => kick(left - 1), 250)));
    };
    kick(40);
  }
  /** A role a key just gave or took moves what that person may pull from me; tell them now, not next round. */
  async function rolesMoved(k) {
    const s = st(k);
    const now = obj(await k.call("key.roles").catch(() => null));
    const was = s.roles || {};
    s.roles = now;
    for (const pub of new Set([...Object.keys(now), ...Object.keys(was)])) {
      if (JSON.stringify(now[pub] || []) !== JSON.stringify(was[pub] || []) && k.greet && k.greet.nudge) k.greet.nudge(pub);
    }
  }
  function menusSoon(k) {
    const s = st(k);
    clearTimeout(s.menuT);
    s.menuT = unref(setTimeout(() => { refreshMenus(k).catch(() => {}); }, 300));
  }
  /** null = the owner removed it; undefined = not here yet, so the offer's copy stands. */
  async function readSection(k, path, owner) {
    const b = await k.db.resolveJSON(path).catch(() => undefined);
    if (b && typeof b === "object") {
      const sec = sectionOf(Object.assign({}, b, { id: path[path.length - 1] }));
      const w = k.call ? await k.call("key.whose", { path }).catch(() => null) : null;
      if (w && w.by && w.by !== owner) sec.by = { pub: w.by, tid: str(w.byTid, 80), ts: w.ts || 0 };
      return sec;
    }
    const claims = await k.ledger.at(path).catch(() => []);
    if (claims.some((c) => c.hash)) needSoon(k, path);
    const mine = claims.filter((c) => String(c.pub).toLowerCase() === owner).sort((a, c) => c.ts - a.ts)[0];
    return mine && !mine.hash ? null : undefined;
  }
  async function shopSections(k, tid, pub) {
    const owner = String(pub || "").toLowerCase();
    const base = shopRoot(tid, owner);
    const out = [];
    for (const id of await k.ledger.childrenOf(base)) {
      const sec = await readSection(k, [...base, id], owner);
      if (sec) out.push(sec);
    }
    return out;
  }
  async function menuNow(k, e) {
    const base = e.body.menu;
    if (!base) return null;
    const root = shopRoot(e.body.from, e.pub);
    const ids = await k.ledger.childrenOf(root).catch(() => []);
    if (!ids.length) return base;
    const got = new Map();
    for (const id of ids) {
      const sec = await readSection(k, [...root, id], e.pub);
      if (sec !== undefined) got.set(id, sec);
    }
    const out = base.map((sec) => (got.has(sec.id) ? got.get(sec.id) : sec));
    for (const [id, sec] of got) if (sec && !base.some((x) => x.id === id)) out.push(sec);
    return out.filter((x) => x && !x.gate);
  }
  /** A gated section is a fence: only that tag's roster syncs it — the hidden menu. */
  async function shopPut(k, p) {
    const raw = obj(p);
    const of = obj(raw.of);
    if (of.pub && String(of.pub).toLowerCase() !== k.id.pubHex) {
      const owner = String(of.pub).toLowerCase(), tid = str(of.tid, 80);
      if (!PUB_RE.test(owner) || !tid) throw new Error("whose store?");
      const sec = sectionOf(raw);
      const path = [...shopRoot(tid, owner), sec.id];
      await k.call("key.write", { path, json: sec });
      st(k).pend.set(keyOf(path), { pub: owner, tid, at: Date.now() });
      emit(k, "shop", keyOf(path));
      const w = await k.call("key.whose", { path }).catch(() => null);
      return Object.assign(sec, w && w.by ? { by: { pub: w.by, tid: str(w.byTid, 80) || k.id.traceid, ts: w.ts || Date.now() } } : {});
    }
    const sec = sectionOf(p);
    const path = [...shopRoot(k.id.traceid, k.id.pubHex), sec.id];
    await k.db.writeJSON(path, sec);
    if (sec.gate) await k.trust.setPathTags(path, ["E:3600:D:O:" + sec.gate]);
    else {
      const scope = await k.trust.pathTagsFor(path).catch(() => null);
      if (scope && scope.at === keyOf(path)) await k.trust.clearPathTags(path);
    }
    await refreshMenus(k);
    return sec;
  }
  async function shopDel(k, p) {
    const id = segOf(obj(p).id || p);
    const path = [...shopRoot(k.id.traceid, k.id.pubHex), id];
    await k.ledger.claim(k.id, path, "");
    const scope = await k.trust.pathTagsFor(path).catch(() => null);
    if (scope && scope.at === keyOf(path)) await k.trust.clearPathTags(path);
    await refreshMenus(k);
    return true;
  }

  // ---- focus --------------------------------------------------------------------------------
  /**
   * Whole square or my own corner of it. Focus cuts /market and opens only the cells around me,
   * the shards of my own intents and the words I watch — the rest of the world never lands here.
   */
  async function setFocus(k, p) {
    const o = obj(p);
    const s = st(k);
    const doc = await k.trust.readPolicyDoc();
    for (const key of Object.keys(doc)) if (key.startsWith(ROOT[0] + "\n")) delete doc[key];
    if (!o.on) {
      doc[ROOT[0]] = [DEFAULT_LAW];
      s.focus = null;
    } else {
      const shards = new Set((s.focus && s.focus.keep) || []);
      const near = geoOf(o.near, false);
      if (near) for (const c of nearCells(near)) shards.add(c);
      for (const w of (Array.isArray(o.words) ? o.words : [])) for (const t of tokens(w)) shards.add(PLACELESS + t);
      if (o.placeless !== false) shards.add(PLACELESS);
      for (const key of s.byAuthor.get(k.id.pubHex) || []) {
        const e = s.idx.get(key);
        if (e && !e.parent) for (const sh of e.body.shards || []) shards.add(sh);
      }
      doc[ROOT[0]] = [];
      for (const sh of shards) doc[keyOf([ROOT[0], sh])] = [DEFAULT_LAW];
      s.focus = { on: true, near, keep: [...shards] };
    }
    await k.trust.writePolicyDoc(doc);
    await k.trust.reconcileDerived().catch(() => {});
    await k.local.set(["market", "focus"], s.focus).catch(() => {});
    return status(k);
  }
  /** In focus, writing or bidding in a shard means wanting to hear back from it. */
  async function holdShards(k, list) {
    const s = st(k);
    if (!s.focus || !s.focus.on) return;
    const add = list.filter((sh) => !s.focus.keep.includes(sh));
    if (!add.length) return;
    const doc = await k.trust.readPolicyDoc();
    for (const sh of add) { doc[keyOf([ROOT[0], sh])] = [DEFAULT_LAW]; s.focus.keep.push(sh); }
    await k.trust.writePolicyDoc(doc);
    await k.local.set(["market", "focus"], s.focus).catch(() => {});
  }
  function status(k) {
    const s = st(k);
    const now = Date.now();
    let asks = 0, offers = 0, bids = 0, expired = 0;
    for (const e of s.idx.values()) {
      if (e.parent) { bids++; continue; }
      if (e.body.exp <= now) { expired++; continue; }
      if (e.body.side === "ask") asks++; else offers++;
    }
    return { focus: s.focus && s.focus.on ? { near: s.focus.near, shards: s.focus.keep.length } : null, duty: !!(s.duty && s.duty.on),
      asks, offers, bids, expired, words: s.df.size, learned: s.assoc.size };
  }

  // ---- feed ---------------------------------------------------------------------------------
  async function feed(k, p) {
    const o = obj(p);
    const s = st(k);
    const hidden = await hiddenSet(k);
    const now = Date.now();
    const near = geoOf(o.near, false);
    const radiusKm = num(o.km, 0.5, 20000) || 25;
    const place = str(o.place, 80);
    const q = str(o.q, 200);
    const qv = q ? expand(s, (() => { const v = new Map(); addTo(v, tokens(q), 1); return v; })()) : null;
    const pool = [];
    for (const e of s.idx.values()) {
      if (!live(e, now)) continue;
      if (e.pub !== k.id.pubHex && hidden.has(e.pub)) continue;
      if (o.side && e.body.side !== o.side) continue;
      if (o.role && e.body.role !== o.role && !(e.body.roles || []).some((r) => r.role === o.role)) continue;
      if ((o.kind && e.body.kind !== o.kind) || (o.by && e.pub !== o.by) || (o.cond && e.body.cond !== o.cond)) continue;
      if (e.body.vis === "people" && e.pub !== k.id.pubHex && !(e.body.who || []).includes(k.id.pubHex) && !taskParty(k, e)) continue;
      const g = e.body.kind === "goods" && e.body.side === "offer" ? glance(e.body) : null;
      const amt = g && g.from != null ? g.from : e.body.price ? e.body.price.amt : null;
      const lo = num(o.min, 0, 1e12), hi = num(o.max, 0, 1e12);
      if ((lo != null && (amt == null || amt < lo)) || (hi != null && (amt == null || amt > hi)) || (o.stock && g && g.left === 0)) continue;
      let dist = null;
      // A named place lets in whatever carries the name, wherever its pin sits, plus its region.
      const tagged = !!place && LT.Place.named(e.body, place);
      if (near || place) {
        const g = e.body.at || (e.body.route && e.body.route.a);
        if (g && near) dist = e.body.route ? Math.min(km(near, e.body.route.a), km(near, e.body.route.b), toSegment(near, e.body.route.a, e.body.route.b).d) : km(near, g);
        if (!tagged) {
          if (!g) { if (o.remote === false || place) continue; }
          else if (!near || dist > radiusKm + (e.body.r || 0)) continue;
        }
      }
      const sim = qv ? cosine(s, qv, e.tf) : 1;
      if (qv && sim < SIM_MIN) continue;
      const geoW = dist == null ? (near ? 0.6 : 1) : 1 / (1 + dist / 5);
      pool.push({ e, dist, amt, base: Math.pow(sim, 0.6) * geoW * quality(s, e) * fresh(e) * (e.body.menu ? STORE_W : 1) });
    }
    const sort = o.sort || "smart";
    if (sort === "new") pool.sort((a, b) => b.e.ts - a.e.ts);
    else if (sort === "near") pool.sort((a, b) => (a.dist == null ? 1e9 : a.dist) - (b.dist == null ? 1e9 : b.dist));
    else if (sort === "price" || sort === "-price") {
      const d = sort === "price" ? 1 : -1;
      pool.sort((a, b) => (a.amt == null) - (b.amt == null) || d * (a.amt - b.amt));
    } else pool.sort((a, b) => b.base - a.base);
    const top = pool.slice(0, 400);
    const imps = await impsOf(k, top.map((x) => x.e));
    const scope = o.scope || "all";
    const rows = top.filter((x) => inScope(scope, imps[x.e.pub]) && (x.e.body.vis !== "circle" || x.e.pub === k.id.pubHex || taskParty(k, x.e) || inScope("circle", imps[x.e.pub])))
      .map((x) => ({ x, sc: sort === "smart" ? x.base * trustW(imps[x.e.pub], repOf(s, x.e.pub)) : 0 }));
    if (sort === "smart") rows.sort((a, b) => b.sc - a.sc);
    const off = Math.max(0, Number(o.after) || 0);
    const lim = Math.max(1, Math.min(100, Number(o.limit) || 40));
    const items = rows.slice(off, off + lim).map(({ x }) => Object.assign(cardOf(k, x.e, imps), { dist: x.dist == null ? null : +x.dist.toFixed(2) }));
    return { items, next: off + lim < rows.length ? off + lim : null, total: rows.length };
  }
  /**
   * What people on the square call places — a pin's own name ("火星東城"), a duty area, the city a
   * device put on its pin — with where each sits, how spread out it is and how often it is used.
   */
  async function places(k, p) {
    const o = obj(p);
    const s = st(k);
    const off = await hiddenSet(k);
    const at = geoOf(o.at, false);
    const lim = num(o.km, 1, 20000) || 1000;
    const now = Date.now();
    const by = new Map();
    const add = (g, name, kind, pub) => {
      if (LT.Place.generic(name)) return;
      const id = LT.Place.key(name);
      const x = by.get(id) || { name: str(name, 80), kind, pts: [], who: new Set() };
      if (kind === "city") x.kind = "city";
      x.pts.push(g);
      x.who.add(pub);
      by.set(id, x);
    };
    for (const e of s.idx.values()) {
      if (!live(e, now)) continue;
      if (e.pub !== k.id.pubHex && off.has(e.pub)) continue;
      for (const g of [e.body.at, e.body.route && e.body.route.a, e.body.route && e.body.route.b]) {
        if (!g) continue;
        if (g.label) add(g, g.label, "place", e.pub);
        if (g.city) add(g, g.city, "city", e.pub);
      }
    }
    const out = [];
    for (const x of by.values()) {
      const c = { lat: x.pts.reduce((n, g) => n + g.lat, 0) / x.pts.length, lng: x.pts.reduce((n, g) => n + g.lng, 0) / x.pts.length };
      const d = at ? km(at, c) : null;
      if (d != null && d > lim) continue;
      out.push({ name: x.name, kind: x.kind, lat: +c.lat.toFixed(5), lng: +c.lng.toFixed(5), n: x.pts.length, who: x.who.size,
        r: +Math.max(...x.pts.map((g) => km(c, g))).toFixed(2), km: d == null ? null : +d.toFixed(2) });
    }
    const rank = (x) => Math.log2(1 + x.who) * Math.log2(2 + x.n) / (1 + (x.km == null ? 0 : x.km) / 20);
    return out.sort((a, b) => rank(b) - rank(a)).slice(0, Math.max(1, Math.min(80, Number(o.limit) || 30)));
  }

  // ---- sweep --------------------------------------------------------------------------------
  /** Expired strangers leave this device a day after they close; their author's copy decides the rest. */
  async function sweep(k) {
    const s = st(k);
    const now = Date.now();
    const me = k.id.pubHex;
    for (const e of [...s.idx.values()]) {
      if (e.pub === me || e.parent || e.body.exp + DROP_AFTER_MS > now) continue;
      for (const kid of [...(s.kids.get(e.key) || [])]) {
        const c = s.idx.get(kid);
        if (c && c.pub !== me) { await k.ledger.dropLocal(c.path, c.pub).catch(() => {}); unlink(s, c); }
      }
      for (const sh of e.body.shards || [e.path[1]]) await k.ledger.dropLocal([ROOT[0], sh, e.id], e.pub).catch(() => {});
      unlink(s, e);
      s.touch.delete(e.key);
    }
  }

  async function ensureLaw(k) {
    const doc = await k.trust.readPolicyDoc().catch(() => null);
    if (!doc || Object.prototype.hasOwnProperty.call(doc, ROOT[0])) return;
    doc[ROOT[0]] = [DEFAULT_LAW];
    await k.trust.writePolicyDoc(doc);
  }

  async function chain(k, p) {
    let start = entryAt(k, obj(p).key || p);
    if (start.parent) start = st(k).idx.get(start.parent) || start;
    if (!canRead(k, start, await impsOf(k, [start]))) throw new Error("not for you");
    let e = start;
    const seen = new Set();
    while (e.body.of && !seen.has(e.id)) {
      seen.add(e.id);
      const up = taskById(k, e.body.of);
      if (!up) break;
      e = up;
    }
    const s = st(k);
    const nodes = [];
    const walk = (node, depth) => {
      if (!node || depth > CHAIN_MAX || nodes.some((n) => n.id === node.id)) return;
      const pub = progOf(s, node);
      const touch = (s.touch.get(node.key) || new Map()).get(node.pub) || {};
      nodes.push({
        key: node.key.split("\n").join("/"), id: node.id, title: node.body.title || "", depth,
        of: node.body.of || "", split: node.body.split || 0, step: pub.step, flag: pub.flag,
        author: { pub: node.pub, tid: node.body.from }, agent: node.body.agent || null,
        miles: (node.body.miles || []).map((m) => ({ id: m.id, title: m.title, done: (touch.miles || {})[m.id] === "done" })),
        mine: node.pub === k.id.pubHex,
      });
      for (const c of kidsOf(k, node.id)) walk(c, depth + 1);
    };
    walk(e, 0);
    return { root: nodes[0] ? nodes[0].key : e.key.split("\n").join("/"), depth: nodes.reduce((n, x) => Math.max(n, x.depth), 0), nodes };
  }
  async function delegate(k, p) {
    const o = obj(p);
    const parent = entryAt(k, o.key || o.of);
    const rest = Object.assign({}, o);
    delete rest.key;
    return post(k, Object.assign(rest, { side: "ask", kind: "work", of: parent.id, re: undefined }));
  }
  async function revise(k, p) {
    const o = obj(p);
    const pr = pairAt(k, o.key);
    const v = await dealView(k, pr.intent, pr.bidId);
    if (!v) throw new Error("no deal here");
    if (v.role !== "client") throw new Error("only the employer asks for changes");
    const text = str(o.text, 500);
    if (!text) throw new Error("say what to change");
    const bidE = st(k).idx.get(pr.intent.key + "\n" + v.bid);
    await writeDeal(k, v.peer, pr.intent, bidE, { step: "underway", changes: text });
    await touchMine(k, pr.intent, { prog: "underway" });
    await fanProg(k, pr.intent);
    return dealView(k, pr.intent, v.bid);
  }
  async function dispute(k, p) {
    const o = obj(p);
    const pr = pairAt(k, o.key);
    const v = await dealView(k, pr.intent, pr.bidId);
    if (!v) throw new Error("no deal here");
    const text = str(o.text, 500);
    if (!text) throw new Error("say what happened");
    const bidE = st(k).idx.get(pr.intent.key + "\n" + v.bid);
    await writeDeal(k, v.peer, pr.intent, bidE, { dispute: text });
    await touchMine(k, pr.intent, { flag: "dispute" });
    await fanProg(k, pr.intent);
    return dealView(k, pr.intent, v.bid);
  }
  async function mile(k, p) {
    const o = obj(p);
    const e = entryAt(k, o.key);
    if (e.pub !== k.id.pubHex || e.parent) throw new Error("only the author reviews a milestone");
    const id = segOf(o.id).slice(0, 16);
    if (!(e.body.miles || []).some((m) => m.id === id)) throw new Error("no such milestone");
    const had = ((st(k).touch.get(e.key) || new Map()).get(k.id.pubHex) || {}).miles || {};
    const miles = Object.assign({}, had, { [id]: o.done === false ? "open" : "done" });
    await touchMine(k, e, { miles });
    return miles;
  }
  async function drafts(k, p) {
    const o = obj(p);
    const key = ["market", "drafts"];
    let list = await k.local.get(key).catch(() => null);
    if (!Array.isArray(list)) list = [];
    if (!Object.keys(o).length) return list;
    if (o.drop) {
      list = list.filter((d) => d.id !== o.drop);
      await k.local.set(key, list);
      return list;
    }
    const row = {
      id: str(o.id, 16) || rid(), ts: Date.now(), title: str(o.title, TITLE_MAX), text: para(o.text, TEXT_MAX),
      deliver: para(o.deliver, 800), caps: (Array.isArray(o.caps) ? o.caps : []).map((x) => str(x, 32)).filter(Boolean).slice(0, 8),
      price: o.free ? null : priceOf(o.price), free: o.free === true, vis: VIS.has(o.vis) ? o.vis : "public",
      who: (Array.isArray(o.who) ? o.who : []).map((x) => String(x).toLowerCase()).filter((x) => PUB_RE.test(x)).slice(0, 16),
      miles: (Array.isArray(o.miles) ? o.miles : []).map((m) => str(obj(m).title || m, 80)).filter(Boolean).slice(0, 8),
      deadline: num(o.deadline, 0, Date.now() + TTL_MAX * 2), role: str(o.role, 24).toLowerCase(),
      agent: o.agent ? str(obj(o.agent).id || o.agent, 24) : "",
    };
    const i = list.findIndex((d) => d.id === row.id);
    if (i >= 0) list[i] = row; else list.unshift(row);
    list = list.slice(0, 20);
    await k.local.set(key, list);
    return list;
  }

  function mount(k) {
    const s = st(k);
    if (k.db && k.db.watch) {
      k.db.watch(ROOT, (path, pub, rec) => onClaim(k, path, pub, rec));
      k.db.watch(["profile"], (path, pub, rec) => {
        const wp = typeof k.appStatePath === "function" ? k.appStatePath("worldtalk").join("\n") : "";
        if (wp && String(path) === wp) {
          st(k).off = null;
          emit(k, "filter", wp);
          return;
        }
        const segs = String(path).split("\n");
        const at = segs.indexOf(DEAL);
        if (at === 6 && segs.length >= 8) {
          const e = st(k).idx.get(st(k).byId.get(segs[7]) || "");
          if (e) { emit(k, "deal", e.key); settle(k).catch(() => {}); fillLegs(k, e).catch(() => {}); }
          whenReady(k, segs, String(pub || "").toLowerCase(), rec, () => noteDeal(k, segs, String(pub || "").toLowerCase()));
        }
        const me = k.id.pubHex, by = String(pub || "").toLowerCase();
        if (segs[3] === SHOP && segs.length === 5) {
          whenReady(k, segs, by, rec, () => {
            emit(k, "shop", keyOf(segs.slice(0, 4)));
            if (segs[2] === me && by !== me) menusSoon(k);
          });
        } else if (segs[3] === ORDERS && segs.length >= 5) {
          emit(k, "order", keyOf(segs.slice(0, 5)));
          if (segs.length === 7 && segs[5] === "act" && segs[2] === me && by === segs[6] && by !== me)
            whenReady(k, segs, by, rec, () => { if (st(k).loaded) onAct(k, segs, by); });
        }
      });
    }
    if (k.on) {
      k.on("identity", () => S.delete(k));
      k.on("key", (ev) => {
        keysMoved(k);
        if (ev && ev.t === "roles") rolesMoved(k).catch(() => {});
      });
      k.on("peer", (peer) => {
        const s2 = st(k), now = Date.now();
        for (const [key, to] of s2.pend) {
          if (now - to.at > DAY_MS) s2.pend.delete(key);
          else if (peer && peer.pub === to.pub && k.pushClaim) k.pushClaim(key.split("\n"), to).catch(() => {});
        }
      });
    }
    s.ready = loadAll(k).catch((e) => console.warn("market load", e.message || e));
    s.ready.then(() => scanActs(k)).catch(() => {});
    s.sweepT = unref(setInterval(() => { sweep(k).catch(() => {}); renewDuty(k).catch(() => {}); }, SWEEP_MS));
    const ready = (fn) => async (p) => { await st(k).ready; return fn(k, p); };
    const api = {
      post: ready(post),
      close: ready(close),
      get: ready(async (k2, p) => {
        const e = entryAt(k2, obj(p).key || p);
        const s2 = st(k2);
        const kids = [...(s2.kids.get(e.key) || [])].map((x) => s2.idx.get(x)).filter(Boolean).sort((a, b) => a.ts - b.ts);
        const imps = await impsOf(k2, [e, ...kids]);
        if (!canRead(k2, e, imps)) throw new Error("not for you");
        const card = cardOf(k2, e, imps, true);
        if (e.body.menu) {
          const menu = await menuNow(k2, e);
          if (menu !== e.body.menu) Object.assign(card, { menu }, glance(Object.assign({}, e.body, { menu })));
        }
        const ask = (x) => (e.body.side === "ask" ? e.body : x.body), off = (x) => (e.body.side === "ask" ? x.body : e.body);
        const map = s2.touch.get(e.key) || new Map();
        const no = new Set((map.get(e.pub) || {}).no || []);
        const counters = (map.get(e.pub) || {}).counters || {};
        card.answers = kids.map((x) => Object.assign(cardOf(k2, x, imps, true), { meter: priceFit(ask(x), off(x)), declined: no.has(x.id), counter: counters[x.id] == null ? null : counters[x.id] }));
        const direct = e.pub === k2.id.pubHex || kids.some((x) => x.pub === k2.id.pubHex);
        card.touches = [...map].map(([pub, t]) => (direct ? Object.assign({ pub }, t) : { pub, prog: t.prog || "", flag: t.flag || "", ts: t.ts, miles: t.miles || null }));
        if (e.pub === k2.id.pubHex) {
          card.deals = [];
          for (const id of (map.get(e.pub) || {}).deals || []) { const v = await dealView(k2, e, id); if (v) card.deals.push(v); }
          card.deal = card.deals[card.deals.length - 1] || null;
        } else card.deal = await dealView(k2, e, pairAt(k2, e.key).bidId);
        return card;
      }),
      feed: ready(feed),
      match: ready(async (k2, p) => {
        const o = obj(p);
        const q = o.key ? entryAt(k2, o.key) : draftOf(k2, obj(o.draft));
        return matchFor(k2, q, o);
      }),
      plan: ready(async (k2, p) => {
        const o = obj(p);
        return plan(k2, o.key ? entryAt(k2, o.key) : draftOf(k2, obj(o.draft), "ask"), o);
      }),
      meter: (p) => {
        const o = obj(p);
        return priceFit(intentOf(Object.assign({ side: "ask", title: "x" }, obj(o.ask)), true), intentOf(Object.assign({ side: "offer", title: "x" }, obj(o.offer)), true));
      },
      bid: ready(bid),
      accept: ready(accept),
      step: ready(step),
      rate: ready(rate),
      deals: ready(deals),
      say: ready(say),
      talk: ready(talk),
      mine: ready(async (k2) => {
        const s2 = st(k2);
        const list = [...(s2.byAuthor.get(k2.id.pubHex) || [])].map((x) => s2.idx.get(x)).filter((e) => e && !e.parent).sort((a, b) => b.ts - a.ts);
        const imps = await impsOf(k2, list);
        return list.map((e) => cardOf(k2, e, imps));
      }),
      shop: ready(async (k2, p) => {
        const o = obj(p);
        const pub = String(o.pub || k2.id.pubHex).toLowerCase();
        return shopSections(k2, o.tid || (pub === k2.id.pubHex ? k2.id.traceid : (await k2.trust.peerInfo(pub)).traceid), pub);
      }),
      shopPut: ready(shopPut),
      shopDel: ready(shopDel),
      work: ready(work),
      act: ready(act),
      edit: ready(edit),
      counter: ready(counter),
      sent: ready(sent),
      rfq: ready(rfq),
      chat: ready(chat),
      chats: ready(chats),
      price: (p) => priceCart(obj(p).sections || [], obj(p).cart || []),
      reputation: ready(async (k2, p) => repOf(st(k2), String(obj(p).pub || p).toLowerCase())),
      focus: ready(setFocus),
      status: ready(async (k2) => status(k2)),
      words: (p) => tokens(obj(p).text != null ? obj(p).text : p),
      duty: ready(async (k2, p) => (p && Object.keys(obj(p)).length ? duty(k2, p) : dutyOf(st(k2)))),
      here: (p) => setHere(k, p),
      jobs: ready(jobs),
      take: ready(take),
      untake: ready(untake),
      instant: ready(instant),
      heat: ready(heat),
      places: ready(places),
      chain: ready(chain),
      delegate: ready(delegate),
      revise: ready(revise),
      dispute: ready(dispute),
      mile: ready(mile),
      drafts: ready(drafts),
      skip: ready(skip),
      inbox: ready(inbox),
      decline: ready(decline),
      stops: ready(stops),
      today: ready(today),
    };
    k.svc("market", api, {
      _hint: "everybody needs and offers: intents (ask · offer) matched by meaning, place, route, time, each side's price and trust; changes arrive as event \"market\"",
      post: { hint: "{side:ask|offer, title, text, role, roles[{role,need,share,from:prev,to:me}], needs, at|route{a,b,detour}, r, when{from,to}, price{amt,cur,per,flex}, qty, cap, words, ttl, menu:true, kind:goods|work, photos, cond:new|used|refurb, brand, cat, axes[{name,values}], skus[{opts,price,stock,code}], stock, tiers[{min,price}], moq, lead, unit}", sig: "<json>" },
      close: { hint: "withdraw my intent {key}", sig: "<json>" },
      get: { hint: "one intent with its answers, touches and deal {key}", sig: "<json>", readOnly: true },
      feed: { hint: "browse {side, kind, by:<pub>, cond, min, max, stock:true, near{lat,lng}, km, place:<name>, remote:false, q, role, scope, sort:smart|new|near|price|-price, limit, after}", sig: "<json>", readOnly: true },
      match: { hint: "counterparts for {key} or {draft}", sig: "<json>", readOnly: true },
      plan: { hint: "many-party bundles for an ask with roles {key} or {draft}", sig: "<json>", readOnly: true },
      meter: { hint: "where two prices meet {ask, offer}", sig: "<json>", readOnly: true },
      bid: { hint: "answer an intent {re, text, price, offer, cart[{section,item,sku,qty,picks}], at, fee, note, eta, lead}", sig: "<json>" },
      accept: { hint: "take one answer to my intent {re, bid, price}", sig: "<json>" },
      step: { hint: "move a deal {key, step:accepted|underway|delivered|done|cancelled}", sig: "<json>" },
      rate: { hint: "rate the other side of a deal {key, rate:1-5, text}", sig: "<json>" },
      deals: { hint: "deals I am in", sig: "", readOnly: true },
      say: { hint: "message the other side of a deal {key, text}", sig: "<json>" },
      talk: { hint: "messages of a deal {key}", sig: "<json>", readOnly: true },
      mine: { hint: "my intents", sig: "", readOnly: true },
      shop: { hint: "menu sections I can see {pub, tid}", sig: "<json>", readOnly: true },
      shopPut: { hint: "write a menu section {id, title, gate:tag, items[{name, price, groups[{label,min,max,opts[{label,delta,groups}]}]}], of{pub,tid} writes that store by a key that names write}", sig: "<json>" },
      work: { hint: "a store a key lets me see {pub, tid} → {ok, role, can, exp, sections, orders, waiting}", sig: "<json>", readOnly: true },
      act: { hint: "ask a store I can write to act on an order {pub, tid, id, act:accept|decline|step|cancel, step, code}; their device does it once while the key holds", sig: "<json>" },
      shopDel: { hint: "remove a menu section {id}", sig: "<json>" },
      edit: { hint: "rewrite my intent in place, keeping its answers {key, ...post fields}", sig: "<json>" },
      counter: { hint: "name my price back on an answer to my intent {re, bid, price}", sig: "<json>" },
      sent: { hint: "my answers (orders, offers, quotes) and where each stands", sig: "", readOnly: true },
      rfq: { hint: "requests for quote I could answer: goods asks naming or fitting my goods offers", sig: "", readOnly: true },
      chat: { hint: "ask before a deal on one intent {key, text, to{pub,tid} when it is mine}", sig: "<json>" },
      chats: { hint: "pre-deal threads on one intent {key}", sig: "<json>", readOnly: true },
      price: { hint: "price a cart {sections, cart[{section,item,sku,qty,picks}]} → total, lines, errors, short (stock)", sig: "<json>", readOnly: true },
      reputation: { hint: "ratings between accepted pairs {pub}", sig: "<json>", readOnly: true },
      focus: { hint: "hold the whole square or only my corner {on, near{lat,lng}, words, placeless}", sig: "<json>" },
      status: { hint: "what this device holds", sig: "", readOnly: true },
      words: { hint: "how a text is read", sig: "<text>", readOnly: true },
      duty: { hint: "my shift: {on, roles, area{lat,lng,r}|{follow,r}, rate{amt,per,base,min,cur,flex}, rates{role:rate}, cap, auto{on,minFare,maxPickupKm}, title} — {} reads it", sig: "<json>" },
      here: { hint: "where this device is now (kept local, never published) {lat,lng}", sig: "<json>" },
      jobs: { hint: "asks for my shift, priced from where I am, with stacks and timed offers {at, sort:best|near|pay, limit}", sig: "<json>", readOnly: true },
      take: { hint: "answer a job at the meter's price from where I am {key, role, fare, text}", sig: "<json>" },
      untake: { hint: "withdraw my answer to a job not yet agreed {key}", sig: "<json>" },
      instant: { hint: "my ask takes the first runner inside its price band {key, on, max, minRate} — {key} reads", sig: "<json>" },
      heat: { hint: "asks around me by role and spot {at, km}", sig: "<json>", readOnly: true },
      places: { hint: "names people give places on the square, near first {at, km, limit} → [{name, kind:place|city, lat, lng, n, who, r, km}]", sig: "<json>", readOnly: true },
      chain: { hint: "delegation tree of a task {key} — status and reward split, never private chats", sig: "<json>", readOnly: true },
      delegate: { hint: "sub-task of one I am in {key, title, text, deliver, split, price|free, caps, vis, who, miles, deadline, agent}", sig: "<json>" },
      revise: { hint: "employer sends a delivery back {key, text}", sig: "<json>" },
      dispute: { hint: "flag a deal {key, text}", sig: "<json>" },
      mile: { hint: "employer marks a milestone {key, id, done:false}", sig: "<json>" },
      drafts: { hint: "local task drafts; {} lists, {drop:id} removes, otherwise saves", sig: "<json>" },
      skip: { hint: "hide one job from my list {key, undo}", sig: "<json>" },
      inbox: { hint: "answers waiting on my intents {kind:work}", sig: "<json>", readOnly: true },
      decline: { hint: "turn one answer down {re, bid}", sig: "<json>" },
      stops: { hint: "my pickups and drops in order from where I am {at}", sig: "<json>", readOnly: true },
      today: { hint: "my earnings: today, the last 7 days, by role, time online", sig: "", readOnly: true },
    });
    return ensureLaw(k);
  }

  window.LT = Object.assign(window.LT || {}, {
    Market: { mount, tokens, geohash, priceCart, ROOT, DEFAULT_LAW },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/market.js", __lt_core_market);
})();
