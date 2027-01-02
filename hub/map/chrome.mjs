/* hub/map/chrome.mjs — everything a person presses on the map: search, places, directions, measuring, layers, saved places.
 * It works with nothing but the device; whoever offers mapsource@1 (see hub/map/osm.js) adds pictures, search and roads, and
 * only after the person turns it on. Kept in this identity's own workspace, so it follows its devices and nobody else. */
import { w } from './words.mjs';
import { t, currentLang, pickName } from './i18n.mjs';
import { createGround } from './ground.mjs';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const svg = (d, n = 20) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', ways: '<path d="M12 3l9 9-9 9-9-9zM9.5 14v-2.5h5M12.8 9.2l2.2 2.3-2.2 2.2"/>',
  layers: '<path d="M12 4l9 4.8-9 4.8-9-4.8zM3.5 13.2L12 17.8l8.5-4.6"/>', measure: '<path d="M3.5 15.5l12-12 5 5-12 12zM7 12l2 2M10 9l2 2M13 6l2 2"/>', star: '<path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.8l-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
  here: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5"/>', copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  pin: '<path d="M12 21s7-6.2 7-11.3A7 7 0 0 0 5 9.700C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.700" r="2.400"/>', pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>', swap: '<path d="M8 4v15M8 4L4.500 7.500M8 4l3.500 3.500M16 20V5M16 20l3.500-3.500M16 20l-3.500-3.500"/>', tilt: '<path d="M7 8h10l4 9H3z"/>', globe: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c3.500 3 3.500 14 0 17M12 3.500c-3.500 3-3.500 14 0 17"/>',
};
const D = Math.PI / 180, R = 6371008.8;
const metres = (a, b) => 2 * R * Math.asin(Math.min(1, Math.sqrt(Math.sin((b.lat - a.lat) * D / 2) ** 2 + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.sin((b.lng - a.lng) * D / 2) ** 2)));
const far = (m) => (m < 1000 ? Math.round(m) + ' m' : m < 1e5 ? (m / 1000).toFixed(m < 1e4 ? 2 : 1) + ' km' : Math.round(m / 1000).toLocaleString('en') + ' km');
const wide = (m2) => (m2 < 1e5 ? Math.round(m2).toLocaleString('en') + ' m²' : (m2 / 1e6).toLocaleString('en', { maximumFractionDigits: m2 < 1e8 ? 2 : 0 }) + ' km²');
function area(p) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; let d = b.lng - a.lng; if (d > 180) d -= 360; if (d < -180) d += 360; s += d * D * (2 + Math.sin(a.lat * D) + Math.sin(b.lat * D)); } return Math.abs(s * R * R / 2); }
const long = (s, LT) => { const m = Math.max(1, Math.round(s / 60)), f = (n, u) => { try { return new Intl.NumberFormat(currentLang(LT), { style: 'unit', unit: u, unitDisplay: 'short' }).format(n); } catch { return n + ' ' + u; } }; return m < 60 ? f(m, 'minute') : f(Math.floor(m / 60), 'hour') + (m % 60 ? ' ' + f(m % 60, 'minute') : ''); };
const coord = (p) => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
const zoomFor = (h) => (h.box ? Math.max(600, metres({ lat: h.box.south, lng: h.box.west }, { lat: h.box.north, lng: h.box.east }) * 1.3) : h.rank != null && h.rank <= 0 ? 4e6 : h.rank === 1 ? 2e5 : h.rank === 2 ? 6e4 : /country|continent|state/.test(h.kind || '') ? 2e6 : /city|town/.test(h.kind || '') ? 4e4 : 1800);

/** Whose work the Earth is made of (resampled). Their licences ask for this line: keep it wherever the data goes. */
export const CREDITS = ["NOAA ETOPO 2022 (public domain)","Natural Earth (public domain)","CHELSA v2.1, Karger et al. (CC0)","SoilGrids 2.0, ISRIC (CC BY 4.0)","HYDE 3.3 via Pastclim, doi.org/10.5281/zenodo.23208896 (CC BY 4.0)","RESOLVE Ecoregions 2017, Dinerstein et al. (CC BY 4.0)"];

export const CHROME_CSS = `
  .mp{--b:var(--lt-surface,#fff);--t:var(--lt-text,#1c1f24);--m:var(--lt-muted,#6b7280);--l:var(--lt-border,rgba(0,0,0,.12));--h:var(--lt-surface-2,#f4f5f7);--a:var(--lt-accent,#1a73e8);--s:0 1px 3px rgba(0,0,0,.22),0 4px 14px rgba(0,0,0,.14)}
  .mp button,.mp input,.mp select{font:inherit;color:inherit}
  .mc{position:absolute;left:12px;top:12px;width:376px;max-height:calc(100% - 24px);z-index:6;display:flex;flex-direction:column;gap:8px;pointer-events:none}
  .mc>*{pointer-events:auto}.mc [hidden],.mr [hidden],.mp>[hidden]{display:none!important}
  .mc-bar{display:flex;align-items:center;height:48px;flex:none;border-radius:24px;background:var(--b);color:var(--t);box-shadow:var(--s);padding:0 4px 0 14px}
  .mc-bar input{flex:1;min-width:0;height:100%;border:0;background:none;outline:none;font-size:16px;padding:0 10px}.mc-bar input::placeholder{color:var(--m)}.mc-bar input::-webkit-search-cancel-button{display:none}
  .mi{width:40px;height:40px;flex:none;border:0;border-radius:50%;background:none;display:grid;place-items:center;cursor:pointer;color:var(--m)}.mi:hover{background:var(--h)}.mi.a{color:var(--a)}
  .mc-chips{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;flex:none;margin:0 -4px;padding:2px 4px}.mc-chips::-webkit-scrollbar{display:none}
  .mc-chips button{flex:none;height:34px;padding:0 14px;border:0;border-radius:17px;background:var(--b);color:var(--t);box-shadow:var(--s);cursor:pointer;font-size:14px}
  .mc-card{background:var(--b);color:var(--t);border-radius:16px;box-shadow:var(--s);overflow:auto;min-height:0;overscroll-behavior:contain}
  .mc-row{display:flex;align-items:center;gap:12px;width:100%;min-height:52px;padding:8px 16px;border:0;background:none;text-align:start;cursor:pointer}.mc-row:hover{background:var(--h)}.mc-row>svg,.mc-row>i{flex:none;color:var(--m);font-style:normal;width:20px;text-align:center}
  .mc-row span{flex:1;min-width:0}.mc-row b,.mc-row small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mc-row b{font-weight:500;font-size:15px}.mc-row small{color:var(--m);font-size:13px}.mc-row em{font-style:normal;color:var(--m);font-size:13px;flex:none}
  .mc-hd{display:flex;align-items:center;padding:12px 8px 4px 18px}.mc-hd b{flex:1;font-size:19px;font-weight:600;line-height:1.25;overflow-wrap:anywhere}
  .mc-sub{padding:0 18px 6px;color:var(--m);font-size:13.5px;line-height:1.5}.mc-sub button{border:0;background:none;padding:0;color:inherit;cursor:pointer;font-variant-numeric:tabular-nums}
  .mc-acts{display:flex;gap:4px;padding:6px 10px 10px;border-bottom:1px solid var(--l)}.mc-acts button{flex:1;min-width:0;border:0;background:none;border-radius:12px;padding:8px 2px;display:grid;justify-items:center;gap:5px;color:var(--a);font-size:12.5px;cursor:pointer}.mc-acts button:hover{background:var(--h)}.mc-acts button>svg{box-sizing:content-box;padding:9px;border-radius:50%;border:1px solid var(--l)}.mc-acts .on>svg{background:var(--a);color:var(--b);border-color:var(--a)}
  .mc h4{margin:14px 18px 4px;font-size:12.5px;font-weight:600;color:var(--m)}
  .mc-g{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:6px 16px 8px}.mc-g button{border:0;background:none;padding:0;cursor:pointer;font-size:13px}.mc-g i{display:block;height:58px;border-radius:12px;margin-bottom:5px;border:2px solid transparent;outline:1px solid var(--l);background-size:cover}.mc-g .on i{border-color:var(--b);outline:2px solid var(--a)}.mc-g .on{color:var(--a);font-weight:600}
  .g-earth{background:radial-gradient(circle at 42% 38%,#7fa25f 0 22%,#3f78ad 46%,#1d4677)}.g-street{background:linear-gradient(115deg,transparent 46%,#f6c65b 46% 53%,transparent 53%),linear-gradient(25deg,transparent 58%,#fff 58% 64%,transparent 64%),linear-gradient(#dfe9d8,#eef0ea)}.g-satellite{background:linear-gradient(140deg,#2c4427,#4d6a3b 40%,#7d7353 62%,#31516a 63%)}.g-other{background:linear-gradient(140deg,#b9a77c,#e4d8b4)}
  .mc i.sw{width:38px;height:22px;border-radius:11px;background:var(--l);position:relative;flex:none;transition:background .15s}.mc i.sw::after{content:"";position:absolute;left:2px;top:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.35);transition:transform .15s}.mc [aria-checked=true] i.sw{background:var(--a)}.mc [aria-checked=true] i.sw::after{transform:translateX(16px)}
  .mc-note{padding:8px 18px 14px;color:var(--m);font-size:13px;line-height:1.5}
  .mc-rng{display:flex;align-items:center;gap:12px;padding:2px 18px 8px}.mc-rng input{flex:1;accent-color:var(--a)}
  .mc form{display:flex;gap:8px;padding:8px 16px 4px}.mc form input,.mc-f input{flex:1;min-width:0;height:42px;border:1px solid var(--l);border-radius:10px;background:var(--h);padding:0 12px;font-size:16px;outline:none}.mc form input:focus,.mc-f input:focus{border-color:var(--a)}.mc form select{height:42px;max-width:110px;border:1px solid var(--l);border-radius:10px;background:var(--h);padding:0 6px;font-size:14px}
  .mc .pri{height:42px;padding:0 16px;border:0;border-radius:10px;background:var(--a);color:var(--b);font-weight:600;cursor:pointer}.mc .sec{height:40px;margin:6px 16px 14px;border:1px solid var(--l);border-radius:10px;background:none;cursor:pointer;width:calc(100% - 32px)}
  .mc [data-sh-msg]{padding:2px 18px 12px;font-size:13px;color:var(--m);min-height:18px}.mc [data-sh-msg].err{color:#d93025}
  .mc-alt{display:flex;flex-wrap:wrap;gap:6px;padding:4px 16px}.mc-alt button{border:1px solid var(--l);background:none;border-radius:16px;height:32px;padding:0 12px;font-size:13px;cursor:pointer}
  .mc-seg{display:flex;gap:4px;padding:8px 16px}.mc-seg button{flex:1;height:36px;border:0;border-radius:18px;background:none;cursor:pointer;font-size:14px;color:var(--m)}.mc-seg .on{background:var(--h);color:var(--a);font-weight:600}
  .mc-f{display:grid;grid-template-columns:1fr 40px;gap:6px 4px;padding:8px 8px 4px 16px;align-items:center}.mc-f .mi{grid-column:2;grid-row:1/3}.mc-f input{grid-column:1}
  .mc-big{padding:6px 18px 2px;font-size:21px;font-weight:600}
  .mr{position:absolute;right:12px;z-index:5;display:flex;flex-direction:column;gap:10px}.mr.top{top:12px}.mr.bot{bottom:28px}
  .mr>button,.mr>div{background:var(--b);color:var(--t);border:0;box-shadow:var(--s);border-radius:12px;overflow:hidden}.mr button{width:42px;height:42px;display:grid;place-items:center;cursor:pointer;border:0;background:var(--b);color:var(--t)}.mr button:hover{background:var(--h)}.mr .on{color:var(--a)}.mr>div button+button{border-top:1px solid var(--l)}
  .m-ft{position:absolute;right:62px;bottom:6px;z-index:4;display:flex;gap:12px;align-items:flex-end;font-size:11px;color:#fff;text-shadow:0 0 3px #000,0 0 3px #000;pointer-events:none}.m-sc{border:solid #fff;border-width:0 1.5px 1.5px;height:5px;text-align:center;box-shadow:0 1px 2px rgba(0,0,0,.5)}.m-sc span{position:relative;top:-11px}
  .m-tip{position:absolute;left:50%;bottom:34px;transform:translateX(-50%);z-index:8;background:#202124;color:#fff;border-radius:10px;padding:10px 16px;font-size:14px;box-shadow:var(--s);max-width:80%}
  .m-net{position:absolute;inset:0;z-index:1;pointer-events:none}
  @media (max-width:719px){.mc{left:10px;right:10px;width:auto;top:10px;bottom:0;max-height:none}.mc-card{margin:0 -10px;border-radius:18px 18px 0 0;margin-top:auto;max-height:52%;padding-bottom:env(safe-area-inset-bottom)}.mc-card.r{margin:0;border-radius:16px;max-height:60%}.mr.top{top:112px}.mp.up .mr.bot,.mp.up .m-ft{display:none}.m-ft{right:64px}}
`;

export const CHROME_HTML = (LT) => `
  <canvas class="m-net" data-net></canvas>
  <div class="mc mp-srch-host">
    <div class="mc-bar mp-srch" data-bar>${svg(I.search)}<input type="search" data-q autocomplete="off" enterkeyhint="search" placeholder="${esc(w('search', LT))}" aria-label="${esc(w('search', LT))}"><button type="button" class="mi" data-clear hidden aria-label="${esc(w('close', LT))}">${svg(I.x)}</button><button type="button" class="mi a" data-ways title="${esc(w('ways', LT))}" aria-label="${esc(w('ways', LT))}">${svg(I.ways)}</button></div>
    <div class="mc-chips" data-chips hidden></div>
    <div class="mc-card r" data-res hidden></div>
    <div class="mc-card mp-sh" data-sheet hidden></div>
  </div>
  <div class="mr top" data-rail>
    ${[['layers', 'data-layer-btn'], ['measure', 'data-measure'], ['saved', 'data-saved']].map(([k, a]) => `<button type="button" ${a} title="${esc(w(k, LT))}" aria-label="${esc(w(k, LT))}">${svg(I[k === 'saved' ? 'star' : k])}</button>`).join('')}
  </div>
  <div class="mr bot mp-ctl">
    <button type="button" data-here title="${esc(w('here', LT))}" aria-label="${esc(w('here', LT))}">${svg(I.here)}</button>
    <button type="button" data-tilt title="${esc(w('tilt', LT))}" aria-label="${esc(w('tilt', LT))}">${svg(I.tilt)}</button>
    <button type="button" data-north title="${esc(w('north', LT))}" aria-label="${esc(w('north', LT))}"><svg data-needle width="22" height="22" viewBox="0 0 24 24"><path d="M12 2.500l4 9.500H8z" fill="#e5484d"/><path d="M12 21.500l4-9.500H8z" fill="currentColor" opacity=".45"/></svg></button>
    <div><button type="button" data-zin title="${esc(w('closer', LT))}" aria-label="${esc(w('closer', LT))}">${svg('<path d="M12 5v14M5 12h14"/>')}</button><button type="button" data-zout title="${esc(w('away', LT))}" aria-label="${esc(w('away', LT))}">${svg('<path d="M5 12h14"/>')}</button></div>
  </div>
  <div class="m-ft"><span data-by></span><div class="m-sc" data-scale><span></span></div></div>`;

/** Files people already have: GeoJSON, GPX, KML → { points, lines, areas }. */
export function readPlaces(text) {
  const out = { points: [], lines: [], areas: [] }, ok = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180, P = (c) => ({ lat: +c[1], lng: +c[0] }), ring = (r) => r.map(P).filter((p) => ok(p.lat, p.lng));
  if (/^\s*[{[]/.test(text)) {
    const go = (g, name) => {
      if (!g) return; const c = g.coordinates;
      if (g.type === 'FeatureCollection') return (g.features || []).forEach((f) => go(f)); if (g.type === 'Feature') return go(g.geometry, (g.properties && (g.properties.name || g.properties.title)) || ''); if (g.type === 'GeometryCollection') return (g.geometries || []).forEach((x) => go(x, name));
      if (g.type === 'Point' && ok(+c[1], +c[0])) out.points.push(Object.assign(P(c), { label: String(name || '').slice(0, 80) })); if (g.type === 'MultiPoint') c.forEach((x) => go({ type: 'Point', coordinates: x }, name));
      if (g.type === 'LineString') out.lines.push(ring(c)); if (g.type === 'MultiLineString') c.forEach((x) => out.lines.push(ring(x))); if (g.type === 'Polygon' && c[0]) out.areas.push(ring(c[0])); if (g.type === 'MultiPolygon') c.forEach((x) => x[0] && out.areas.push(ring(x[0])));
    }; go(JSON.parse(text));
  } else {
    const d = new DOMParser().parseFromString(text, 'text/xml'), all = (n, e = d) => [...e.getElementsByTagName(n)], label = (e) => { const n = all('name', e)[0]; return n ? n.textContent.trim().slice(0, 80) : ''; };
    for (const e of all('wpt')) { const p = { lat: +e.getAttribute('lat'), lng: +e.getAttribute('lon') }; if (ok(p.lat, p.lng)) out.points.push(Object.assign(p, { label: label(e) })); }
    for (const e of [...all('trkseg'), ...all('rte')]) out.lines.push([...all('trkpt', e), ...all('rtept', e)].map((q) => ({ lat: +q.getAttribute('lat'), lng: +q.getAttribute('lon') })).filter((p) => ok(p.lat, p.lng)));
    for (const e of all('Placemark')) for (const c of all('coordinates', e)) { const r = ring(c.textContent.trim().split(/\s+/).map((x) => x.split(','))), k = c.parentNode.nodeName; if (k === 'Point' && r[0]) out.points.push(Object.assign(r[0], { label: label(e) })); else if (k === 'LineString') out.lines.push(r); else if (r.length > 2) out.areas.push(r); }
  }
  const thin = (r) => { const k = Math.ceil(r.length / 1500); return k > 1 ? r.filter((_, i) => i % k === 0 || i === r.length - 1) : r; };
  out.points = out.points.slice(0, 400); out.lines = out.lines.filter((r) => r.length > 1).slice(0, 60).map(thin); out.areas = out.areas.filter((r) => r.length > 2).slice(0, 60).map(thin);
  return out;
}

/** A small map inside another program shows the ground this person chose in the Map, and nothing if they chose none. */
export async function sameGround({ kernel, THREE, globe, touch, names, root }) {
  const v = kernel && kernel.appStatePath ? await kernel.db.resolveJSON([...kernel.appStatePath('map'), 'mine.json']).catch(() => null) : null, [key, lay] = String((v && v.base) || '').split('#');
  if (!lay) return null;
  const p = ((await Promise.resolve(kernel.call('parts.providers', { role: 'mapsource', v: 1 })).catch(() => [])) || []).find((x) => x.key === key); if (!p) return null;
  const h = await kernel.use({ role: 'mapsource', v: 1, path: p.path }), l = (await h.call('info')).layers.find((x) => x.id === lay); if (!l) { h.release(); return null; }
  const g = createGround(THREE, (a, b) => globe.elevationAt(a, b), touch); g.set({ max: l.max, by: l.by, give: (q) => h.call('tile', { layer: l.id, z: q.z, x: q.x, y: q.y }) }, { opacity: v.fade || 1 }); globe.ground = g; names(l.kind === 'street');
  const by = document.createElement('div'); by.style.cssText = 'position:absolute;left:8px;bottom:4px;font-size:10px;color:#fff;text-shadow:0 0 3px #000;pointer-events:none;z-index:4'; by.textContent = l.by; root.appendChild(by); touch();
  return { destroy() { g.destroy(); h.release(); } };
}

export function createChrome({ kernel, root, LT, THREE, rig, globe, service, namesStore, view, draw, onLayer, labels }) {
  const $ = (s) => root.querySelector(s), W = (k, ...a) => w(k, LT, ...a), bar = $('[data-bar]'), q = $('[data-q]'), res = $('[data-res]'), sheet = $('[data-sheet]'), chips = $('[data-chips]'), net = $('[data-net]'), lang = () => currentLang(LT);
  const S = { base: 'earth', fade: 1, names: true, grid: false, sun: false, star: true, online: [], saved: [], files: [] };
  let srcs = null, me = null, tap = null, mode = '', spot = null, way = null, rule = [], found = [], dead = false, saveT = 0, tipT = 0, sunT = 0;
  const path = () => (kernel && kernel.appStatePath ? [...kernel.appStatePath('map'), 'mine.json'] : null);
  const keep = () => { clearTimeout(saveT); saveT = setTimeout(() => { const p = path(); if (p) kernel.db.writeJSON(p, S).catch(() => {}); }, 500); };
  const tip = (s) => { let e = $('.m-tip'); if (!e) { e = document.createElement('div'); e.className = 'm-tip'; e.setAttribute('role', 'status'); root.appendChild(e); } e.textContent = s; clearTimeout(tipT); tipT = setTimeout(() => e.remove(), 3200); };
  const ground = createGround(THREE, (a, b) => globe.elevationAt(a, b), () => view.touch());
  globe.ground = ground;

  // ---- who else has something to show ----
  async function sources() {
    if (srcs) return srcs;
    const list = await Promise.resolve(kernel && kernel.call ? kernel.call('parts.providers', { role: 'mapsource', v: 1 }) : []).catch(() => []), out = [];
    for (const p of Array.isArray(list) ? list.slice(0, 12) : []) try { const h = await kernel.use({ role: 'mapsource', v: 1, path: p.path }); out.push({ key: p.key, h, i: await h.call('info') }); } catch (e) { console.warn('[map] source', p.key, e); }
    return (srcs = out);
  }
  const live = (can) => (srcs || []).filter((s) => S.online.includes(s.key) && (!can || (s.i[can] && (!Array.isArray(s.i[can]) || s.i[can].length))));
  async function base(id, quiet) {
    const [key, lay] = String(id).split('#'), s = lay ? (await sources()).find((x) => x.key === key) : null, l = s && s.i.layers.find((x) => x.id === lay);
    S.base = l ? id : 'earth';
    if (l) { if (!S.online.includes(key)) S.online.push(key); ground.set({ max: l.max, by: l.by, give: (p) => s.h.call('tile', { layer: l.id, z: p.z, x: p.x, y: p.y }) }, { opacity: S.fade }); } else ground.set(null);
    $('[data-by]').textContent = l ? l.by : ''; labels(S.names, l && l.kind === 'street'); if (!quiet) keep(); chipsOn(); view.touch();
  }
  async function online(key, on) { S.online = S.online.filter((k) => k !== key); if (on) S.online.push(key); else if (S.base.startsWith(key + '#')) await base('earth', true); keep(); chipsOn(); }
  function chipsOn() { const s = live('kinds')[0]; chips.hidden = !s || mode === 'ways'; if (s) { chips.innerHTML = s.i.kinds.map((k) => `<button type="button" data-k="${esc(k)}">${esc(W(k))}</button>`).join(''); for (const b of chips.children) b.onclick = () => { q.value = b.textContent; $('[data-clear]').hidden = false; more(b.dataset.k); }; } }

  // ---- what is drawn for the person ----
  function paint() {
    const pins = [], lines = [], areas = [], A = '#1a73e8';
    if (S.star) for (const p of S.saved) pins.push({ id: 's' + p.id, lat: p.lat, lng: p.lng, label: p.label, colour: '#f5b400', saved: p });
    for (const f of S.files) if (f.on) { for (const p of f.points) pins.push({ lat: p.lat, lng: p.lng, label: p.label, colour: f.colour, free: 1 }); for (const r of f.lines) lines.push({ points: r, colour: f.colour }); for (const r of f.areas) areas.push({ points: r, colour: f.colour }); }
    for (const h of found) pins.push({ lat: h.lat, lng: h.lng, label: h.label, colour: '#e5484d', hit: h });
    if (spot) pins.push({ lat: spot.lat, lng: spot.lng, colour: '#e5484d', label: spot.label || '' });
    if (me) pins.push({ lat: me.lat, lng: me.lng, colour: '#1a73e8', label: W('here') });
    if (way && way.points) lines.push({ points: way.points, colour: A }); if (mode === 'ways' && way) for (const p of [way.a, way.b]) if (p) pins.push({ lat: p.lat, lng: p.lng, colour: p === way.a ? A : '#e5484d', label: p.label });
    if (rule.length) { for (const p of rule) pins.push({ lat: p.lat, lng: p.lng, colour: '#fff' }); if (rule.length > 1) (rule.length > 2 ? areas : lines).push({ points: rule, colour: '#ffd166' }); }
    draw(pins, lines, areas);
  }
  const show = (html, cls) => { sheet.innerHTML = html; sheet.hidden = false; sheet.scrollTop = 0; res.hidden = true; root.classList.add('up'); sheet.classList.add('on'); const x = sheet.querySelector('[data-sh-x]'); if (x) x.onclick = close; view.obstacles(); return sheet; };
  function close() { mode = ''; spot = null; way = null; rule = []; tap = null; sheet.hidden = true; sheet.classList.remove('on'); sheet.innerHTML = ''; root.classList.remove('up'); for (const b of root.querySelectorAll('.mr .on')) b.classList.remove('on'); bar.hidden = false; chipsOn(); paint(); view.obstacles(); }
  const head = (s) => `<div class="mc-hd"><b>${esc(s)}</b><button type="button" class="mi" data-sh-x aria-label="${esc(W('close'))}">${svg(I.x)}</button></div>`;
  const row = (icon, b, small, em, attr = '') => `<button type="button" class="mc-row" ${attr}>${icon}<span><b>${esc(b)}</b>${small ? `<small>${esc(small)}</small>` : ''}</span>${em || ''}</button>`;
  const sw = (on, b, small, attr) => `<button type="button" class="mc-row" role="switch" aria-checked="${!!on}" ${attr}><span><b>${esc(b)}</b>${small ? `<small>${esc(small)}</small>` : ''}</span><i class="sw"></i></button>`;
  const go = (h, ms) => { rig.flyTo({ lng: h.lng, lat: h.lat, dist: h.dist || zoomFor(h), ms }); namesStore.prefetchFor(h.lng, h.lat, h.dist || zoomFor(h)); };

  // ---- one place ----
  async function place({ lat, lng, feature = null, hit = null }) {
    if (tap) return; mode = 'place'; found = hit ? found : []; spot = { lat, lng, label: (feature && feature.label) || (hit && hit.label) || '' }; const mine = spot; paint();
    const lg = lang(), rev = await service.reverse({ lat, lng, layer: view.layer(), lang: lg }).catch(() => ({ elev: 0, isLand: false }));
    const det = feature && !hit ? await service.name({ id: feature.id, path: feature.path, layer: feature.layer || view.layer() }).catch(() => null) : null; if (mine !== spot) return;
    const wx = rev.weather || {}, alts = (det && det.alternatives) || [], sign = det && det.signers ? det.signers.length : 0, had = S.saved.find((p) => metres(p, mine) < 25), kind = (feature && feature.kind) || 'landmark';
    const title = mine.label || (had && had.label) || (rev.isLand ? coord(mine) : t('ocean', LT));
    show(`${head(title)}<div class="mc-sub">${hit && hit.sub ? esc(hit.sub) + '<br>' : ''}${feature && !hit ? esc(t(kind, LT)) + (sign ? ' · ' + esc(t('signedBy', LT)) + ' ' + sign : '') + '<br>' : ''}<button type="button" data-copy title="${esc(W('copy'))}">${coord(mine)}</button> · ${rev.elev || 0} m${wx.tempC != null ? ' · ' + esc(W('usual', Math.round(wx.tempC) + '°C')) : ''}</div>
      <div class="mc-acts"><button type="button" data-go>${svg(I.ways)}${esc(W('ways'))}</button><button type="button" data-star class="${had ? 'on' : ''}">${svg(I.star)}<span>${esc(W(had ? 'unsave' : 'save'))}</span></button><button type="button" data-copy>${svg(I.copy)}${esc(W('copy'))}</button><button type="button" data-rule>${svg(I.measure)}${esc(W('measure'))}</button></div>
      <h4>${esc(W('edit'))}</h4>${alts.length ? `<div class="mc-alt">${alts.map((a, i) => `<button type="button" data-alt="${i}">${esc(pickName(a.record.name, lg))} (${a.votes})</button>`).join('')}</div>` : ''}
      <form data-suggest-form><input name="nm" maxlength="100" value="${esc(feature && !hit ? pickName(feature.name, lg) || '' : hit ? hit.label : '')}" placeholder="${esc(t('name', LT))}" aria-label="${esc(t('name', LT))}"><select name="kd" aria-label="${esc(t('layer', LT))}">${['landmark', 'city', 'town', 'place', 'nature', 'water', 'road'].map((k) => `<option value="${k}"${k === kind ? ' selected' : ''}>${esc(t(k, LT))}</option>`).join('')}</select><button type="submit" class="pri">${esc(t('save', LT))}</button></form>
      <div data-sh-msg></div>${det && det.path ? `<button type="button" class="sec" data-discuss>${esc(t('discuss', LT))}</button>` : ''}`);
    for (const b of sheet.querySelectorAll('[data-copy]')) b.onclick = () => copy(coord(mine));
    sheet.querySelector('[data-go]').onclick = () => ways(null, Object.assign({}, mine, { label: title }));
    sheet.querySelector('[data-rule]').onclick = () => measure([{ lat, lng }]);
    sheet.querySelector('[data-star]').onclick = (e) => { const i = S.saved.findIndex((p) => metres(p, mine) < 25), b = e.currentTarget; if (i >= 0) S.saved.splice(i, 1); else S.saved.unshift({ id: Date.now().toString(36), lat: +lat.toFixed(6), lng: +lng.toFixed(6), label: title, space: 'earth' }); S.saved.length = Math.min(300, S.saved.length); b.classList.toggle('on', i < 0); b.querySelector('span').textContent = W(i < 0 ? 'unsave' : 'save'); keep(); paint(); };
    for (const b of sheet.querySelectorAll('[data-alt]')) b.onclick = () => { sheet.querySelector('[name=nm]').value = pickName(alts[+b.dataset.alt].record.name, lg); };
    const d = sheet.querySelector('[data-discuss]'); if (d) d.onclick = () => kernel.call('shell.open', [['hub', 'consense'], { cmd: 'about', arg: det.path }]).catch((e) => tip(String(e.message || e)));
    const f = sheet.querySelector('form'), msg = sheet.querySelector('[data-sh-msg]');
    f.onsubmit = async (e) => {
      e.preventDefault(); const nm = f.elements.nm.value.trim(), kd = f.elements.kd.value; if (!nm) return; const say = (s, bad) => { msg.className = bad ? 'err' : ''; msg.textContent = s; };
      try { const r = await service.suggest({ id: feature && !hit ? feature.id : undefined, kind: kd, at: { lng, lat }, name: Object.assign({}, feature && !hit && feature.name, { [lg]: nm }), rank: feature && !hit ? feature.rank : kd === 'city' ? 1 : kd === 'town' ? 2 : 3, layer: view.layer() }); if (r && r.ok) { say(t('done', LT) + ' · ' + nm); sheet.querySelector('.mc-hd b').textContent = nm; view.relabel(); } else say((r && r.why) || W('failed'), 1); } catch (x) { say(String((x && x.message) || x), 1); }
    };
  }
  async function copy(s) { try { await navigator.clipboard.writeText(s); tip(W('copied') + ' · ' + s); } catch { const i = document.createElement('textarea'); i.value = s; root.appendChild(i); i.select(); let ok = false; try { ok = document.execCommand('copy'); } catch {} i.remove(); tip((ok ? W('copied') + ' · ' : '') + s); } }

  // ---- search: this device first, then whoever was asked ----
  let seq = 0;
  const list = (hits, tail, pick) => { res.innerHTML = hits.map((h, i) => row(svg(h.star ? I.star : I.pin), h.label, h.sub || (h.source !== 'coord' && h.kind && !h.on ? t(h.kind, LT) : ''), `<em>${far(metres(rig, h))}</em>`, `data-hi="${i}"`)).join('') + tail; res.hidden = false; for (const b of res.querySelectorAll('[data-hi]')) b.onclick = () => pick(hits[+b.dataset.hi]); view.obstacles(); };
  function near(text) { const k = text.toLowerCase(); return [...S.saved.filter((p) => p.label.toLowerCase().includes(k)).slice(0, 3).map((p) => Object.assign({ star: 1, sub: W('saved'), dist: 1800 }, p)), ...service.geocodeNow({ q: text, layer: view.layer(), limit: 6 })]; }
  const choose = (h) => { res.hidden = true; q.value = h.label; q.blur(); $('[data-clear]').hidden = false; go(h); place(h.on || h.star ? { lat: h.lat, lng: h.lng, hit: h } : { lat: h.lat, lng: h.lng, feature: h.source === 'coord' ? null : h }); };
  function typed() {
    const s = q.value.trim(); $('[data-clear]').hidden = !q.value; seq++; if (!s) { res.hidden = true; found = []; paint(); return; }
    const hits = near(s), on = live('search')[0];
    list(hits, on ? '' : hits.length > 4 ? '' : `${hits.length ? '' : `<div class="mc-note" style="padding-bottom:0">${esc(W('none'))}</div>`}<div data-ask></div>`, choose);
    if (on) { const n = seq; clearTimeout(typed.t); typed.t = setTimeout(() => n === seq && ask(s, hits), 320); } else if (hits.length <= 4) sources().then((l) => { const o = l.find((x) => x.i.search), e = res.querySelector('[data-ask]'); if (o && e) { e.innerHTML = row(svg(I.globe), W('online'), W('onlineSub', o.i.name) + ' · ' + W('sees') + W('seesWhat')); e.firstChild.onclick = async () => { await online(o.key, true); ask(s, hits); }; } });
  }
  async function ask(s, hits) { const n = ++seq, src = live('search')[0]; if (!src) return; try { const r = await src.h.call('search', { q: s, near: { lat: rig.lat, lng: rig.lng }, lang: lang(), limit: 8 }); if (n !== seq || dead) return; const all = [...hits, ...r.map((h) => Object.assign(h, { on: 1 })).filter((h) => !hits.some((x) => x.label === h.label && metres(x, h) < 3e4))]; list(all, all.length ? '' : `<div class="mc-note">${esc(W('none'))}</div>`, choose); } catch { if (n === seq) { list(hits, `<div class="mc-note">${esc(W('failed'))}</div>`, choose); } } }
  async function more(kind) { const n = ++seq, src = live('kinds')[0]; if (!src) return; close(); res.innerHTML = `<div class="mc-note">${esc(W('searching'))}</div>`; res.hidden = false; try { const b = view.bounds(), r = await src.h.call('search', { kind, box: rig.dist < 3e5 ? b : undefined, near: { lat: rig.lat, lng: rig.lng }, lang: lang(), limit: 20 }); if (n !== seq) return; found = r.map((h) => Object.assign(h, { on: 1 })).sort((x, y) => metres(rig, x) - metres(rig, y)); paint(); list(found, found.length ? '' : `<div class="mc-note">${esc(W('none'))}</div>`, choose); } catch { res.innerHTML = `<div class="mc-note">${esc(W('failed'))}</div>`; } }
  q.oninput = typed; q.onfocus = () => { if (q.value && res.hidden && mode !== 'ways') typed(); };
  q.onkeydown = (e) => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); if (res.hidden) typed(); const b = res.querySelector('[data-hi],[data-ask] button'); if (b) b.click(); } else if (e.key === 'Escape') { res.hidden = true; view.obstacles(); } };
  $('[data-clear]').onclick = () => { q.value = ''; found = []; typed(); close(); };

  // ---- from here to there ----
  function ways(a, b, by = 'car') {
    close(); mode = 'ways'; way = { a: a || me && Object.assign({ label: W('here') }, me) || null, b: b || null, by, points: null }; bar.hidden = true; chips.hidden = true;
    show(`${head(W('ways'))}<div class="mc-f"><input data-a placeholder="${esc(W('from'))}" aria-label="${esc(W('from'))}"><input data-b placeholder="${esc(W('to'))}" aria-label="${esc(W('to'))}"><button type="button" class="mi" data-swap aria-label="${esc(W('swap'))}">${svg(I.swap)}</button></div><div class="mc-seg">${['car', 'foot', 'bike'].map((k) => `<button type="button" data-by-way="${k}">${esc(W(k))}</button>`).join('')}</div><div data-out></div>`);
    const out = sheet.querySelector('[data-out]'), F = { a: sheet.querySelector('[data-a]'), b: sheet.querySelector('[data-b]') }; let at = way.a ? 'b' : 'a', n = 0;
    const fill = () => { F.a.value = way.a ? way.a.label || coord(way.a) : ''; F.b.value = way.b ? way.b.label || coord(way.b) : ''; for (const s of sheet.querySelectorAll('[data-by-way]')) s.classList.toggle('on', s.dataset.byWay === way.by); };
    const set = (k, p) => { way[k] = p; way.points = null; fill(); at = way.a ? 'b' : 'a'; find(); };
    for (const k of ['a', 'b']) { F[k].onfocus = () => { at = k; F[k].select(); }; let T = 0; F[k].oninput = () => { const s = F[k].value.trim(), m = ++n; clearTimeout(T); if (!s) { out.innerHTML = ''; return; } const put = (h) => { out.innerHTML = h.map((x, i) => row(svg(I.pin), x.label, x.sub || '', `<em>${far(metres(rig, x))}</em>`, `data-hi="${i}"`)).join('') || `<div class="mc-note">${esc(W('none'))}</div>`; for (const b of out.querySelectorAll('[data-hi]')) b.onclick = () => set(k, h[+b.dataset.hi]); }, h = near(s); put(h); const o = live('search')[0]; if (o) T = setTimeout(() => o.h.call('search', { q: s, near: { lat: rig.lat, lng: rig.lng }, lang: lang(), limit: 6 }).then((r) => m === n && put([...h, ...r])).catch(() => {}), 320); }; F[k].onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { const b = out.querySelector('[data-hi]'); if (b) b.click(); } }; }
    for (const s of sheet.querySelectorAll('[data-by-way]')) s.onclick = () => { way.by = s.dataset.byWay; fill(); find(); };
    sheet.querySelector('[data-swap]').onclick = () => { [way.a, way.b] = [way.b, way.a]; fill(); find(); };
    tap = (p) => set(document.activeElement === F.a ? 'a' : document.activeElement === F.b ? 'b' : at, Object.assign({ label: '' }, p));
    async function find() {
      const m = ++n; paint(); if (!way.a || !way.b) { out.innerHTML = `<div class="mc-note">${esc(W('pick'))}</div>`; return; } const { a, b } = way, s = live('route')[0], straight = metres(a, b), fit = (ps) => view.fit(ps);
      const plain = (why) => { way.points = [a, b]; paint(); fit([a, b]); out.innerHTML = `<div class="mc-big">${far(straight)}</div><div class="mc-sub">${esc(W('line'))}</div><div class="mc-note">${esc(why)}</div>`; };
      if (!s) { plain(W('lineSub')); sources().then((l) => { const o = l.find((x) => x.i.route); if (o && m === n) { out.insertAdjacentHTML('beforeend', row(svg(I.globe), o.i.name, W('sees') + W('seesWhat'))); out.lastElementChild.onclick = async () => { await online(o.key, true); chips.hidden = true; find(); }; } }); return; }
      out.innerHTML = `<div class="mc-note">${esc(W('searching'))}</div>`;
      try { const r = await s.h.call('route', { points: [a, b], by: way.by }); if (m !== n || dead) return; if (!r) return plain(W('noWay')); way.points = r.points; paint(); fit(r.points); const turn = (x) => ({ left: '↰', right: '↱', 'slight left': '↖', 'slight right': '↗', 'sharp left': '↶', 'sharp right': '↷', uturn: '↩' }[x.side] || (x.turn === 'arrive' ? '◉' : x.turn === 'roundabout' ? '↻' : '↑')); out.innerHTML = `<div class="mc-big">${esc(long(r.seconds, LT))} <small style="font-weight:400;color:var(--m);font-size:15px">${far(r.meters)}</small></div><div class="mc-sub">${esc(s.i.name)}</div>` + r.steps.map((x, i) => row(`<i>${turn(x)}</i>`, x.road || far(x.meters), x.road ? far(x.meters) : '', '', `data-st="${i}"`)).join(''); for (const e of out.querySelectorAll('[data-st]')) e.onclick = () => go(Object.assign({ dist: 900 }, r.steps[+e.dataset.st])); } catch { if (m === n) plain(W('failed')); }
    }
    fill(); find(); setTimeout(() => (way.b ? F.a : F.b).focus({ preventScroll: true }), 50);
  }

  // ---- how far, how large ----
  function measure(from = []) {
    close(); mode = 'rule'; rule = from.slice(); $('[data-measure]').classList.add('on');
    show(`${head(W('measure'))}<div data-out></div><div class="mc-seg"><button type="button" data-undo>${esc(W('undo'))}</button><button type="button" data-wipe>${esc(W('clear'))}</button></div>`);
    const upd = () => { let d = 0; for (let i = 1; i < rule.length; i++) d += metres(rule[i - 1], rule[i]); sheet.querySelector('[data-out]').innerHTML = rule.length < 2 ? `<div class="mc-note">${esc(W('measureHint'))}</div>` : `<div class="mc-big">${far(d)}</div>${rule.length > 2 ? `<div class="mc-sub">${esc(W('area'))} ${wide(area(rule))}</div>` : ''}`; paint(); };
    tap = (p) => { rule.push(p); upd(); }; sheet.querySelector('[data-undo]').onclick = () => { rule.pop(); upd(); }; sheet.querySelector('[data-wipe]').onclick = () => { rule = []; upd(); }; upd();
  }

  // ---- what the map shows ----
  async function layersPanel() {
    if (mode === 'layers') return close(); close(); mode = 'layers'; $('[data-layer-btn]').classList.add('on');
    const body = () => {
      const g = [{ id: 'earth', n: W('earth'), c: 'earth' }, ...(srcs || []).flatMap((s) => s.i.layers.map((l) => ({ id: s.key + '#' + l.id, n: l.kind === 'street' || l.kind === 'satellite' ? W(l.kind) : l.name, c: l.kind === 'street' || l.kind === 'satellite' ? l.kind : 'other' })))], com = namesStore.listLayers();
      show(`${head(W('layers'))}<h4>${esc(W('ground'))}</h4><div class="mc-g">${g.map((x) => `<button type="button" data-base="${esc(x.id)}" class="${S.base === x.id ? 'on' : ''}"><i class="g-${x.c}"></i>${esc(x.n)}</button>`).join('')}</div>${S.base !== 'earth' ? `<div class="mc-rng"><input type="range" min="0.2" max="1" step="0.05" value="${S.fade}" data-fade aria-label="${esc(W('ground'))}"></div>` : ''}
        <h4>${esc(W('shown'))}</h4>${sw(S.names, W('names'), '', 'data-sw="names"')}${sw(S.grid, W('grid'), '', 'data-sw="grid"')}${sw(S.sun, W('sun'), '', 'data-sw="sun"')}
        ${com.length > 1 ? `<h4>${esc(W('community'))}</h4>${com.map((c) => row(`<i>${c === view.layer() ? '●' : '○'}</i>`, c === 'today' ? t('today', LT) : c, '', '', `data-ly="${esc(c)}"`)).join('')}` : ''}
        <h4>${esc(W('mine'))}</h4>${sw(S.star, W('saved'), String(S.saved.length), 'data-sw="star"')}${S.files.map((f, i) => `<div style="display:flex;align-items:center;padding-inline-end:8px">${sw(f.on, f.name, '', `data-file="${i}"`)}<button type="button" class="mi" data-rm="${i}" aria-label="${esc(W('remove'))}">${svg(I.x, 16)}</button></div>`).join('')}${row(svg('<path d="M12 5v14M5 12h14"/>'), W('add'), W('addSub'), '', 'data-add')}
        <h4>${esc(W('sources'))}</h4>${(srcs || []).map((s, i) => sw(S.online.includes(s.key), s.i.name, W('sees') + W('seesWhat'), `data-src="${i}"`)).join('') || `<div class="mc-note">${esc(W('noSource'))}</div>`}<div class="mc-note" data-credits>${esc(CREDITS.join(" · "))}</div><input type="file" accept=".geojson,.json,.gpx,.kml" data-in hidden>`);
      const each = (a, f) => { for (const b of sheet.querySelectorAll(`[data-${a}]`)) b.onclick = () => f(b.dataset[a], b); }, again = () => { const y = sheet.scrollTop; body(); sheet.scrollTop = y; };
      each('base', async (v) => { await base(v); again(); }); each('ly', (v) => { onLayer(v); again(); }); each('src', async (v) => { const s = srcs[+v]; await online(s.key, !S.online.includes(s.key)); again(); });
      each('sw', (k) => { S[k] = !S[k]; keep(); if (k === 'names') labels(S.names, null); if (k === 'sun') sun(true); paint(); frame(true); again(); });
      each('file', (v) => { S.files[+v].on = !S.files[+v].on; keep(); paint(); again(); }); each('rm', (v) => { S.files.splice(+v, 1); keep(); paint(); again(); });
      const fd = sheet.querySelector('[data-fade]'), inp = sheet.querySelector('[data-in]'); if (fd) fd.oninput = () => { S.fade = +fd.value; ground.opacity(S.fade); keep(); view.touch(); };
      sheet.querySelector('[data-add]').onclick = () => inp.click(); inp.onchange = async () => { const f = inp.files[0]; if (!f) return; try { if (f.size > 8e6) throw 0; const d = readPlaces(await f.text()), all = [...d.points, ...d.lines.flat(), ...d.areas.flat()]; if (!all.length) throw 0; S.files.unshift(Object.assign(d, { name: f.name.slice(0, 60), on: true, colour: ['#e5484d', '#12a594', '#8e4ec6', '#f76b15'][S.files.length % 4] })); S.files.length = Math.min(12, S.files.length); keep(); paint(); view.fit(all); again(); } catch { tip(W('badFile')); } };
    };
    body(); if (!srcs) { await sources(); if (mode === 'layers') body(); }
  }
  function savedPanel() {
    if (mode === 'saved') return close(); close(); mode = 'saved'; $('[data-saved]').classList.add('on');
    show(`${head(W('saved'))}${S.saved.map((p, i) => row(svg(I.star), p.label, coord(p), `<em>${far(metres(rig, p))}</em>`, `data-hi="${i}"`)).join('') || `<div class="mc-note">${esc(W('pick'))}</div>`}${S.saved.length ? `<button type="button" class="sec" data-exp>${esc(W('export'))}</button>` : ''}`);
    for (const b of sheet.querySelectorAll('[data-hi]')) b.onclick = () => { const p = S.saved[+b.dataset.hi]; go(Object.assign({ dist: 1800 }, p)); place({ lat: p.lat, lng: p.lng, hit: p }); };
    const e = sheet.querySelector('[data-exp]'); if (e) e.onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ type: 'FeatureCollection', features: S.saved.map((p) => ({ type: 'Feature', properties: { name: p.label }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })) })], { type: 'application/geo+json' })); a.download = 'places.geojson'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  }

  // ---- where the sun really is now; the grid; the scale ----
  function sun(now) { if (!S.sun) { if (now) globe.setSunDir(null, false); return; } const d = new Date(), y = (d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5, h = d.getUTCHours() + d.getUTCMinutes() / 60, B = 2 * Math.PI * (y - 81) / 365, eq = (9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B)) / 60, la = 23.44 * Math.sin(B) * D, lo = (12 - h - eq) * 15 * D; globe.setSunDir([Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo)], true); view.touch(); }
  sunT = setInterval(() => sun(false), 60000);
  let sig = '';
  function frame(force) {
    const s = [rig.lng.toFixed(4), rig.lat.toFixed(4), rig.dist.toFixed(0), rig.az.toFixed(3), rig.pol.toFixed(3), root.clientWidth, root.clientHeight].join(); if (!force && s === sig) return; sig = s;
    $('[data-needle]').style.transform = `rotate(${(-rig.az / D).toFixed(1)}deg)`;
    const H = root.clientHeight || 1, per = 2 * rig.dist * Math.tan(rig.fov * D / 2) / H, max = per * 110, p = 10 ** Math.floor(Math.log10(max)), v = max / p >= 5 ? 5 * p : max / p >= 2 ? 2 * p : p, sc = $('[data-scale]'); sc.style.width = Math.round(v / per) + 'px'; sc.firstChild.textContent = v >= 1000 ? v / 1000 + ' km' : v + ' m'; sc.style.visibility = rig.dist > 1.5e7 ? 'hidden' : '';
    const c = net.getContext('2d'), r = Math.min(2, devicePixelRatio || 1); if (!S.grid) { if (net.width > 1) net.width = net.height = 1; return; }
    net.width = root.clientWidth * r; net.height = H * r; net.style.width = '100%'; net.style.height = '100%'; c.scale(r, r); c.strokeStyle = 'rgba(255,255,255,.42)'; c.fillStyle = '#fff'; c.shadowColor = '#000'; c.shadowBlur = 3; c.lineWidth = 1; c.font = '11px system-ui';
    const span = rig.dist / 111000, st = [30, 15, 10, 5, 2, 1, .5, .2, .1, .05, .02, .01, .005, .002, .001].find((x) => x < span * .45) || .001, near = Math.min(90, span * 1.6), la0 = Math.max(-90, Math.floor((rig.lat - near) / st) * st), la1 = Math.min(90, rig.lat + near), nl = Math.min(180, near / Math.max(.05, Math.cos(rig.lat * D))), lo0 = Math.floor((rig.lng - nl) / st) * st, lo1 = Math.min(lo0 + 360, rig.lng + nl), dp = st < 1 ? String(st).split('.')[1].length : 0;
    const run = (f, n, tag) => { let on = false, put = false; c.beginPath(); for (let i = 0; i <= n; i++) { const q0 = f(i / n), g = globe.project(q0[0], q0[1], 0); if (!g.visible) { on = false; continue; } if (on) c.lineTo(g.x, g.y); else c.moveTo(g.x, g.y); on = true; if (!put && g.x > 30 && g.y > 90 && g.x < root.clientWidth - 90 && g.y < H - 40) { put = g; } } c.stroke(); if (put) c.fillText(tag, put.x + 3, put.y - 3); };
    for (let a = la0; a <= la1 + 1e-9; a += st) run((k) => [lo0 + (lo1 - lo0) * k, a], 48, Math.abs(a).toFixed(dp) + '°' + (a > 1e-9 ? 'N' : a < -1e-9 ? 'S' : '')); for (let o = lo0; o <= lo1 + 1e-9; o += st) { const x = ((o + 540) % 360) - 180; run((k) => [o, la0 + (la1 - la0) * k], 48, Math.abs(x).toFixed(dp) + '°' + (x > 1e-9 ? 'E' : x < -1e-9 ? 'W' : '')); }
  }
  async function here() {
    try { const p = await kernel.call('geo.once'); me = { lat: p.lat, lng: p.lng }; paint(); go(Object.assign({ dist: 1800 }, me)); } catch { const P = LT && LT.Place && LT.Place.guess ? LT.Place.guess() : null; if (P) go(Object.assign({ dist: 9e5 }, P)); tip(W('noHere')); }
  }
  $('[data-layer-btn]').onclick = layersPanel; $('[data-measure]').onclick = () => (mode === 'rule' ? close() : measure()); $('[data-saved]').onclick = savedPanel; $('[data-ways]').onclick = () => ways(null, null); $('[data-here]').onclick = here;
  $('[data-tilt]').onclick = () => rig.flyTo({ lng: rig.lng, lat: rig.lat, dist: Math.min(rig.dist, 1.2e6), az: rig.az, pol: rig.pol > .6 ? 0 : 1.05, ms: 450 });
  (async () => { const p = path(), v = p ? await kernel.db.resolveJSON(p).catch(() => null) : null; if (dead) return; if (v && typeof v === 'object') { for (const k of Object.keys(S)) if (v[k] != null && typeof v[k] === typeof S[k]) S[k] = v[k]; paint(); if (S.sun) sun(true); labels(S.names, false); if (S.online.length || S.base !== 'earth') { await sources(); await base(S.base, true); } frame(true); } })();

  return {
    place, close, frame, paint, measure, ways, layersPanel, base, sources, online,
    /** A press on the map: a tool takes it first. */
    tap(p, feature, marker) { if (tap) { tap({ lat: p.lat, lng: p.lng }); return true; } if (marker && marker.hit) { place({ lat: marker.lat, lng: marker.lng, hit: marker.hit }); return true; } if (marker && marker.saved) { place({ lat: marker.lat, lng: marker.lng, hit: marker.saved }); return true; } place({ lat: p.lat, lng: p.lng, feature }); return true; },
    state: () => ({ base: S.base, online: S.online.slice(), names: S.names, grid: S.grid, saved: S.saved.length, mode }),
    relang() { q.placeholder = W('search'); chipsOn(); if (mode) close(); },
    destroy() { dead = true; clearInterval(sunT); clearTimeout(saveT); for (const s of srcs || []) { try { s.h.release(); } catch {} } ground.destroy(); },
  };
}
