/* hub/map/chrome.mjs — the Earth as a part of EUS, not a map beside it.
 * A point on it is a path. Opening one shows what EUS already has for any path: the one talk-and-rating part Hub and ConSense
 * share (consense/about), its signed versions, its round tables, and what people need and offer there (core/market). Nothing
 * here keeps a store, a comment or a vote of its own.
 * What lies on the Earth comes from programs of role mapsource@1 that somebody put in Hub: pictures of the ground, things,
 * whole sets of signed names, search, ways. None is named here and none is needed. What such a source knows is raw stuff:
 * the first person who signs it makes it a path of the community, and from then on the path is what everybody sees. */
import { w } from './words.mjs';
import { t, currentLang, pickName } from './i18n.mjs';
import { createGround } from './ground.mjs';
import { dataSource, placesOf } from './data-source.mjs';

/** Levels of names, as the people of a place would divide them; each may come from whom I choose. */
const LEVELS = { country: /^(country|continent|region)$/, city: /^city$/, town: /^(town|village|district)$/, landmark: /./ };
const levelOf = (k) => Object.keys(LEVELS).find((l) => LEVELS[l].test(k || ''));

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const svg = (d, n = 20) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  lens: '<path d="M12 4l9 4.800-9 4.800-9-4.800zM3.500 13.200L12 17.800l8.500-4.600"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', here: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.600" fill="currentColor"/><path d="M12 2.500V6M12 18v3.500M2.500 12H6M18 12h3.500"/>',
  round: '<circle cx="12" cy="12" r="5"/><circle cx="12" cy="3.500" r="1.300"/><circle cx="19.500" cy="16.500" r="1.300"/><circle cx="4.500" cy="16.500" r="1.300"/>', bag: '<path d="M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0"/>', way: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7a3.500 3.500 0 0 0 0-7H9a3.500 3.500 0 0 1 0-7h7"/>', hub: '<path d="M5 5h6v6H5zM13 5h6v6h-6zM5 13h6v6H5zM16 13v6M13 16h6"/>',
};
const D = Math.PI / 180, R = 6371008.8;
const metres = (a, b) => 2 * R * Math.asin(Math.min(1, Math.sqrt(Math.sin((b.lat - a.lat) * D / 2) ** 2 + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.sin((b.lng - a.lng) * D / 2) ** 2)));
const far = (m) => (m < 1000 ? Math.round(m) + ' m' : m < 1e5 ? (m / 1000).toFixed(1) + ' km' : Math.round(m / 1000).toLocaleString('en') + ' km');
const coord = (p) => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
const span = (h) => (h.box ? Math.max(600, metres({ lat: h.box.south, lng: h.box.west }, { lat: h.box.north, lng: h.box.east }) * 1.3) : h.rank != null && h.rank <= 0 ? 3e6 : h.rank === 1 ? 2e5 : h.rank === 2 ? 6e4 : /country|continent|state/.test(h.kind || '') ? 2e6 : /city|town/.test(h.kind || '') ? 4e4 : 1800);

/** Whose work the Earth is made of (resampled). Their licences ask for this line: keep it wherever the data goes. */
export const CREDITS = ["NOAA ETOPO 2022 (public domain)","Natural Earth (public domain)","CHELSA v2.1, Karger et al. (CC0)","SoilGrids 2.0, ISRIC (CC BY 4.0)","HYDE 3.3 via Pastclim, doi.org/10.5281/zenodo.23208896 (CC BY 4.0)","RESOLVE Ecoregions 2017, Dinerstein et al. (CC BY 4.0)"];

export const CHROME_CSS = `
  .mp{--b:var(--lt-surface,#fff);--t:var(--lt-text,#1c1f24);--m:var(--lt-muted,#6b7280);--l:var(--lt-border,rgba(0,0,0,.12));--h:var(--lt-surface-2,#f4f5f7);--a:var(--lt-accent,#1a73e8);--s:0 8px 32px rgba(0,0,0,.28)}
  .mp button,.mp input,.mp select{font:inherit;color:inherit}.mp [hidden]{display:none!important}
  .md{position:absolute;left:50%;bottom:calc(14px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:7;width:min(430px,calc(100% - 24px));background:var(--b);color:var(--t);border-radius:26px;box-shadow:var(--s);overflow:hidden}
  .md-b{display:flex;align-items:center;height:52px;padding:0 6px}.md-b input{flex:1;min-width:0;height:100%;border:0;background:none;outline:none;font-size:16px;padding:0 8px;text-align:center}.md-b input:focus,.md-b input:not(:placeholder-shown){text-align:start}.md-b input::placeholder{color:var(--m)}.md-b input::-webkit-search-cancel-button{display:none}
  .mi{width:42px;height:42px;flex:none;border:0;border-radius:50%;background:none;display:grid;place-items:center;cursor:pointer;color:var(--m)}.mi:hover,.mi.on{background:var(--h);color:var(--t)}
  .md-p{max-height:min(52vh,440px);overflow:auto;overscroll-behavior:contain;border-bottom:1px solid var(--l);padding:6px 0}
  .mw{display:flex;align-items:center;gap:12px;width:100%;min-height:48px;padding:6px 18px;border:0;background:none;text-align:start;cursor:pointer}.mw:hover{background:var(--h)}.mw span{flex:1;min-width:0}.mw b,.mw small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mw b{font-weight:550;font-size:15px}.mw small,.mw em{color:var(--m);font-size:13px;font-style:normal}.mw>svg{color:var(--m);flex:none}.mw i{width:9px;height:9px;border-radius:50%;flex:none;background:var(--c,#fff);box-shadow:0 0 0 1px var(--l)}
  .mw[aria-checked=false]{opacity:.5}.mw[aria-checked] em{width:34px;height:20px;border-radius:10px;background:var(--l);position:relative;flex:none}.mw[aria-checked] em::after{content:"";position:absolute;left:2px;top:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.35);transition:transform .15s}.mw[aria-checked=true] em{background:var(--a)}.mw[aria-checked=true] em::after{transform:translateX(14px)}
  .mg{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding:8px 18px}.mg button{flex:none;min-height:38px;padding:0 15px;border:1px solid var(--l);border-radius:19px;background:none;cursor:pointer;font-size:14px}.mg .on{background:var(--t);color:var(--b);border-color:var(--t)}
  .mn{padding:6px 18px 10px;color:var(--m);font-size:11.5px;line-height:1.45}
  .mk{position:absolute;left:0;top:0;z-index:6;width:356px;max-height:min(620px,calc(100% - 98px));display:flex;flex-direction:column;background:var(--b);color:var(--t);border-radius:22px;box-shadow:var(--s);will-change:transform}
  .mk-h{display:flex;align-items:flex-start;gap:4px;padding:14px 8px 4px 18px;flex:none}.mk-h form{flex:1;min-width:0;display:flex;gap:6px}.mk-h input{flex:1;min-width:0;border:0;border-bottom:1.500px solid transparent;background:none;outline:none;font-size:20px;font-weight:650;padding:2px 0;text-overflow:ellipsis}.mk-h input:hover{border-color:var(--l)}.mk-h input:focus{border-color:var(--a)}.mk-h form button{height:36px;padding:0 14px;border:0;border-radius:18px;background:var(--a);color:var(--b);font-weight:600;cursor:pointer}
  .mk-s{padding:0 18px 8px;color:var(--m);font-size:13px;line-height:1.5;flex:none}.mk-s button{border:0;background:none;padding:0;cursor:pointer;color:inherit;font-variant-numeric:tabular-nums}
  .mvr{display:flex;align-items:center;gap:8px}.mv{display:flex;flex:0 1 120px;height:6px;border-radius:3px;overflow:hidden;background:var(--h)}.mw .mv{flex:0 0 84px}.mv i,.mv u{display:block;height:100%;border-radius:0!important;box-shadow:none!important}.mv i{background:#0b8f84!important}.mv u{background:#aab4bd}
  .mk-a{display:flex;gap:6px;padding:0 14px 10px;flex:none}.mk-a button{flex:1;min-width:0;min-height:42px;border:0;border-radius:14px;background:var(--h);cursor:pointer;display:flex;align-items:center;justify-content:center;gap:7px;font-size:13.5px;font-weight:550}
  .mk-o{overflow:auto;overscroll-behavior:contain;min-height:0;border-top:1px solid var(--l)}.mk-o [data-ab]{padding:14px 16px 20px}
  .mk [data-sh-msg]{padding:0 18px;color:var(--m);font-size:13px}.mk [data-sh-msg]:not(:empty){padding-bottom:8px}.mk .err{color:#d93025!important}
  .mm{position:absolute;left:0;top:0;z-index:3;border:0;background:none;padding:6px;cursor:pointer;display:flex;align-items:center;gap:6px;white-space:nowrap}.mm i{width:13px;height:13px;border-radius:50%;background:var(--c);box-shadow:0 0 0 2.500px #fff,0 1px 5px rgba(0,0,0,.6);flex:none}.mm span{color:#fff;font-size:12.5px;font-weight:600;text-shadow:0 0 3px #000,0 0 3px #000;max-width:150px;overflow:hidden;text-overflow:ellipsis}.mm.me i{background:#1a73e8}
  .m-by{position:absolute;left:10px;bottom:5px;z-index:4;font-size:10px;color:#fff;text-shadow:0 0 3px #000;pointer-events:none}
  .m-tip{position:absolute;left:50%;top:18px;transform:translateX(-50%);z-index:9;background:var(--t);color:var(--b);border-radius:18px;padding:9px 16px;font-size:14px;max-width:84%}
  @media (max-width:719px){.mk{width:auto;left:0;right:0;top:auto;bottom:0;max-height:64%;border-radius:24px 24px 0 0;transform:none!important;z-index:8;padding-bottom:env(safe-area-inset-bottom)}}
`;

export const CHROME_HTML = (LT) => `
  <div data-marks></div><div class="m-by" data-by></div>
  <div class="mk mp-sh" data-sheet hidden></div>
  <div class="md" data-dock><div class="md-p" data-pop hidden></div>
    <div class="md-b mp-srch"><button type="button" class="mi" data-lens title="${esc(w('layers', LT))}" aria-label="${esc(w('layers', LT))}">${svg(I.lens)}</button><input type="search" data-q autocomplete="off" enterkeyhint="search" placeholder="${esc(w('search', LT))}" aria-label="${esc(w('search', LT))}"><button type="button" class="mi" data-north hidden title="${esc(w('north', LT))}" aria-label="${esc(w('north', LT))}"><svg data-needle width="20" height="20" viewBox="0 0 24 24"><path d="M12 2.500l4 9.500H8z" fill="#e5484d"/><path d="M12 21.500l4-9.500H8z" fill="currentColor" opacity=".45"/></svg></button><button type="button" class="mi" data-here title="${esc(w('here', LT))}" aria-label="${esc(w('here', LT))}">${svg(I.here)}</button></div>
  </div>`;

/** A small map inside another program shows the ground this person chose in the Map, and nothing if they chose none. */
export async function sameGround({ kernel, THREE, globe, touch, names, root }) {
  const v = kernel && kernel.appStatePath ? await kernel.db.resolveJSON([...kernel.appStatePath('map'), 'mine.json']).catch(() => null) : null, [key, lay] = String((v && v.base) || '').split('#');
  if (!lay) return null;
  const p = ((await Promise.resolve(kernel.call('parts.providers', { role: 'mapsource', v: 1 })).catch(() => [])) || []).find((x) => x.key === key); if (!p) return null;
  const h = await kernel.use({ role: 'mapsource', v: 1, path: p.path }), l = (await h.call('info')).layers.find((x) => x.id === lay); if (!l) { h.release(); return null; }
  const g = createGround(THREE, (a, b) => globe.elevationAt(a, b), touch); g.set({ max: l.max, by: l.by, give: (q) => h.call('tile', { layer: l.id, z: q.z, x: q.x, y: q.y }) }, { opacity: v.fade || 1 }); globe.ground = g; names(!!l.names);
  const by = document.createElement('div'); by.style.cssText = 'position:absolute;left:8px;bottom:4px;font-size:10px;color:#fff;text-shadow:0 0 3px #000;pointer-events:none;z-index:4'; by.textContent = l.by; root.appendChild(by); touch();
  return { destroy() { g.destroy(); h.release(); } };
}

export function createChrome({ kernel, root, LT, THREE, rig, globe, service, namesStore, view, draw, labels }) {
  const $ = (s) => root.querySelector(s), W = (k, ...a) => w(k, LT, ...a), q = $('[data-q]'), pop = $('[data-pop]'), card = $('[data-sheet]'), marksEl = $('[data-marks]'), lang = () => currentLang(LT), call = (n, p) => Promise.resolve(kernel && kernel.call ? kernel.call(n, p) : null), open = (path, arg) => call('shell.open', [path, arg]).catch((e) => tip(String((e && e.message) || e)));
  const S = { base: 'earth', by: {}, names: true, things: true, market: true, topics: true, sun: false, on: [] }; // what I look at; kept in my own workspace
  let srcs = null, me = null, spot = null, way = null, marks = [], about = null, dead = false, saveT = 0, tipT = 0, lifeT = 0, seq = 0, gen = 0, lifeKey = '', sig = '';
  const path = () => (kernel && kernel.appStatePath ? [...kernel.appStatePath('map'), 'mine.json'] : null);
  const keep = () => { clearTimeout(saveT); saveT = setTimeout(() => { const p = path(); if (p) kernel.db.writeJSON(p, S).catch(() => {}); }, 500); };
  const tip = (s) => { let e = $('.m-tip'); if (!e) { e = document.createElement('div'); e.className = 'm-tip'; e.setAttribute('role', 'status'); root.appendChild(e); } e.textContent = s; clearTimeout(tipT); tipT = setTimeout(() => e.remove(), 3200); };
  const ground = createGround(THREE, (a, b) => globe.elevationAt(a, b), () => view.touch()); globe.ground = ground;
  const row = (b, small, em, attr, lead = '') => `<button type="button" class="mw" ${attr}>${lead}<span><b>${esc(b)}</b>${small ? `<small>${esc(small)}</small>` : ''}</span>${em || ''}</button>`;

  // ---- what programs in Hub offer to lie on the Earth ----
  async function sources() {
    if (srcs) return srcs; const list = await call('parts.providers', { role: 'mapsource', v: 1 }).catch(() => []), out = [];
    for (const p of Array.isArray(list) ? list.slice(0, 24) : []) try { const meta = await Promise.resolve(kernel.db.meta(p.path)).catch(() => null), h = meta && /json/.test(meta.mime || '') ? dataSource(Object.assign({ name: p.name }, await kernel.db.resolveJSON(p.path))) : await kernel.use({ role: 'mapsource', v: 1, path: p.path }), i = await h.call('info'); out.push({ key: p.key, path: p.path, h, i: Object.assign({ name: p.name, layers: [] }, i) }); } catch (e) { console.warn('[map] source', p.key, e); }
    return (srcs = out);
  }
  const live = (can) => (srcs || []).filter((s) => S.on.includes(s.key) && s.i[can]);
  async function base(id, quiet) {
    const [key, lay] = String(id).split('#'), s = lay ? (await sources()).find((x) => x.key === key) : null, l = s && s.i.layers.find((x) => x.id === lay); S.base = l ? id : 'earth';
    ground.set(l ? { max: l.max, by: l.by, give: (p) => s.h.call('tile', { layer: l.id, z: p.z, x: p.x, y: p.y }) } : null); $('[data-by]').textContent = l ? l.by || '' : ''; labels(S.names, !!(l && l.names)); if (!quiet) keep(); view.touch();
  }
  /** Turned on, a source may bring whole sets of names signed under its own path; they join ours by the same rules. */
  /** Consensus first: a source fills what nobody signed. Or one level is given to one source alone. */
  const shows = (x) => { const by = S.by[levelOf(x.kind)]; return !by || !S.on.includes(by); };
  view.filter((x) => shows(x));
  /** An address or a file becomes a signed node in Hub: from then on it is everybody's to rate, correct and settle. */
  async function bring(src, label) {
    let doc; const nm = String(label || '').replace(/^https?:\/\//, '').split(/[?#]/)[0].split('/').filter(Boolean).slice(-1)[0] || 'earth', name = nm.replace(/\.\w+$/, '').slice(0, 40);
    try { if (/^https:\/\/\S+$/.test(src)) doc = /\{z\}/.test(src) ? { name: new URL(src.replace(/[{}]/g, '')).hostname, layers: [{ id: 'ground', name, max: 19, url: src }] } : { name, places: src }; else { const j = JSON.parse(src); doc = j.layers || typeof j.places === 'string' ? j : { name: j.name || name, places: placesOf(j) }; if (!doc.layers && !doc.places.length) throw 0; } } catch { return tip(W('failed')); }
    const at = ['hub', 'earth-' + (String(doc.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || Date.now().toString(36))];
    try { await kernel.db.writeJSON(at, doc, { kind: 'app', name: doc.name, mime: 'application/json', provides: [{ role: 'mapsource', v: 1, view: false }] }); srcs = null; const s = (await sources()).find((x) => x.key === at.join('/')); if (s) await turn(s, true); lens(true); } catch (e) { tip(String((e && e.message) || e)); }
  }
  async function turn(s, on, quiet) { S.on = S.on.filter((k) => k !== s.key); if (on) { S.on.push(s.key); for (const r of s.i.names || []) await namesStore.addLayer(r.id, r.root).catch((e) => console.warn('[map] names', e)); } else if (S.base.startsWith(s.key + '#')) await base('earth', true); view.overlays((srcs || []).filter((x) => S.on.includes(x.key)).flatMap((x) => (x.i.names || []).map((r) => r.id))); lifeKey = ''; life(); if (!quiet) keep(); }

  // ---- what is alive in sight ----
  async function life() {
    const b = view.bounds(), km = Math.min(20000, rig.dist / 1000 * 1.1), k = [rig.lat.toFixed(rig.dist < 2e5 ? 2 : 0), rig.lng.toFixed(rig.dist < 2e5 ? 2 : 0), Math.round(Math.log2(rig.dist) * 2), S.things, S.market, S.topics, S.on.join()].join(); if (k === lifeKey) return; lifeKey = k; const n = ++gen, at = { lat: rig.lat, lng: rig.lng };
    const [th, m, tp, ...f] = await Promise.all([S.things ? call('place.near', { at, km, limit: 80 }).catch(() => null) : null, S.market ? call('market.feed', { near: at, km, remote: false, limit: 60 }).catch(() => null) : null, S.topics ? call('topic.scan', { scope: 'all', sort: 'smart', limit: 60 }).catch(() => null) : null, ...live('features').map((s) => s.h.call('features', { bounds: b, zoom: view.zoom(), lang: lang(), limit: 80 }).then((l) => (l || []).map((x) => Object.assign({ from: s.key }, x))).catch(() => null))]); if (n !== gen || dead) return;
    call('net.pace', { at, nearKm: Math.max(1, km / 2), ttlMs: 120000 }).catch(() => {}); // what I look at is near me while I look
    const out = []; for (const x of th || []) if (x.at.lat != null) out.push({ lat: x.at.lat, lng: x.at.lng, label: x.label, c: '#0ea5e9', thing: x });
    for (const c of (m && m.items) || []) { const g = c.at || (c.route && c.route.a); if (g) out.push({ lat: +g.lat, lng: +g.lng, label: c.title, c: c.side === 'ask' ? '#8e4ec6' : '#f76b15', market: c }); }
    for (const c of (tp && (tp.items || tp)) || []) { const g = c.place; if (g && metres(at, g) < km * 1000) out.push({ lat: +g.lat, lng: +g.lng, label: String(c.text || g.label || '').slice(0, 40), c: '#12a594', topic: c }); }
    for (const r of f) for (const x of r || []) if (Number.isFinite(x.lat) && Number.isFinite(x.lng) && (shows(x) ? !view.known(x) : S.by[levelOf(x.kind)] === x.from)) out.push({ lat: x.lat, lng: x.lng, label: String(x.label || ''), c: '#64748b', hit: x });
    marks = out.slice(0, 160); paint();
  }
  function paint() {
    const all = [...marks, ...(me ? [{ lat: me.lat, lng: me.lng, me: 1, label: '' }] : []), ...(spot ? [{ lat: spot.lat, lng: spot.lng, c: '#e5484d', label: '', spot: 1 }] : [])]; marksEl.innerHTML = '';
    for (const m of all) { const b = document.createElement('button'); b.type = 'button'; b.className = 'mm' + (m.me ? ' me' : ''); b.style.setProperty('--c', m.c || '#1a73e8'); b.innerHTML = '<i></i><span></span>'; b.lastChild.textContent = m.label; b.setAttribute('aria-label', m.label || W('here')); if (m.spot || m.me) b.style.pointerEvents = 'none'; b.onclick = () => (m.market ? open(['hub', 'poc', 'market'], { cmd: 'open', arg: m.market.key }) : m.topic ? open(['hub', 'consense'], { cmd: 'about', arg: m.topic.path }) : m.thing ? place({ lat: m.lat, lng: m.lng, thing: m.thing }) : place({ lat: m.lat, lng: m.lng, hit: m.hit })); m.el = b; marksEl.appendChild(b); }
    marksEl._all = all; draw([], way ? [{ points: way, colour: '#1a73e8' }] : [], []); frame(true);
  }
  function frame(force) {
    const s = [rig.lng.toFixed(5), rig.lat.toFixed(5), rig.dist.toFixed(0), rig.az.toFixed(3), rig.pol.toFixed(3), root.clientWidth, root.clientHeight].join(); if (!force && s === sig) return; sig = s; const wd = root.clientWidth, ht = root.clientHeight, used = [];
    for (const m of marksEl._all || []) { const p = globe.project(m.lng, m.lat), on = p.visible && p.x > -20 && p.y > -20 && p.x < wd + 20 && p.y < ht + 20; m.el.style.display = on ? '' : 'none'; if (!on) continue; m.el.style.transform = `translate(${(p.x - 12.5).toFixed(1)}px,${(p.y - 15).toFixed(1)}px)`; const clash = used.some((u) => Math.abs(u[0] - p.x) < 150 && Math.abs(u[1] - p.y) < 20); m.el.lastChild.style.display = clash || !m.label ? 'none' : ''; if (!clash) used.push([p.x, p.y]); }
    const turned = Math.abs(Math.atan2(Math.sin(rig.az), Math.cos(rig.az))) > .03; $('[data-north]').hidden = !turned; $('[data-needle]').style.transform = `rotate(${(-rig.az / D).toFixed(1)}deg)`; if (spot && !card.hidden) follow();
    clearTimeout(lifeT); lifeT = setTimeout(life, 350);
  }
  /** The card stands beside its point and moves with it; out of room or out of sight, it rests at the edge. */
  function follow() { const p = globe.project(spot.lng, spot.lat), wd = root.clientWidth, ht = root.clientHeight, cw = card.offsetWidth, ch = Math.min(card.scrollHeight, ht - 96), right = p.x + 26 + cw < wd - 12, x = Math.max(12, Math.min(wd - cw - 12, right ? p.x + 26 : p.x - 26 - cw)), y = Math.max(12, Math.min(ht - ch - 80, p.y - 60)); card.style.transform = `translate(${Math.round(p.visible ? x : wd - cw - 12)}px,${Math.round(p.visible ? y : 12)}px)`; }

  // ---- one place: a path ----
  let part = null;
  const aboutPart = () => part || (part = Promise.resolve(kernel.db.resolveText(['hub', 'consense', 'about'])).then((src) => (src ? new Function('kernel', 'LT', 'target', src)(kernel, LT, null).make({ esc, zh: (en, tw, cn) => (LT && LT.Lang ? LT.Lang.t(en, tw, cn) : en), onPerson: (pub) => open(['hub', 'consense'], { pub }) }) : null)).catch((e) => { console.warn('[map] about', e); return null; }));
  function close() { if (about) about.close(); about = null; spot = null; way = null; card.hidden = true; card.classList.remove('on'); card.innerHTML = ''; paint(); view.obstacles(); }
  const go = (h, ms) => { rig.flyTo({ lng: h.lng, lat: h.lat, dist: h.dist || span(h), ms }); namesStore.prefetchFor(h.lng, h.lat, h.dist || span(h)); };
  async function place({ lat, lng, feature = null, hit = null, thing = null }) {
    if (thing) feature = { path: thing.path, name: {}, kind: thing.kind, label: thing.label };
    if (about) about.close(); about = null; way = null; pop.hidden = true; const mine = spot = { lat, lng }, lg = lang(); paint(); if (hit && hit.path) feature = { path: hit.path, name: { [lg]: hit.label }, kind: hit.kind, label: hit.label };
    const [rev, det, near] = await Promise.all([service.reverse({ lat, lng, layer: view.layer(), lang: lg }).catch(() => ({ elev: 0 })), feature ? (thing ? call('about.standing', { path: thing.path }).then((s) => ({ path: thing.path, standing: s })) : service.name({ id: feature.id, path: feature.path, layer: feature.layer || view.layer() })).catch(() => null) : null, call('market.feed', { near: { lat, lng }, km: feature && feature.rank <= 1 ? 25 : 2, remote: false, limit: 6, sort: 'near' }).catch(() => null)]); if (mine !== spot || dead) return;
    const wx = rev.weather || {}, p = (det && det.path) || (feature && feature.path) || null, alts = (det && det.alternatives) || [], vs = ((det && det.standing && det.standing.versions) || []).filter((v) => v.hash), top = vs.find((v) => det.winner && v.hash === det.winner.hash) || vs[0], name = (feature && feature.label) || (hit && hit.label) || '', kind = (feature && feature.kind) || 'landmark', here = (near && near.items) || [], raw = !top, most = Math.max(1, ...vs.map((v) => v.heads)), bar = (v) => `<span class="mv" title="${v.trustHeads} / ${v.heads}"><i style="width:${v.trustHeads / most * 100}%"></i><u style="width:${(v.heads - v.trustHeads) / most * 100}%"></u></span><small>${v.trustHeads} / ${v.heads}${v.settled ? ' ✓' : ''}</small>`;
    card.innerHTML = `<div class="mk-h"><form data-suggest-form><input name="nm" maxlength="100" autocomplete="off" value="${esc(name)}" placeholder="${esc(W('edit'))}" aria-label="${esc(W('edit'))}"${thing ? ' readonly' : ''}><button type="submit" ${hit && !hit.path ? '' : 'hidden'}>${esc(t('save', LT))}</button></form><button type="button" class="mi" data-sh-x aria-label="${esc(W('close'))}">${svg(I.x)}</button></div>
      <div class="mk-s">${top ? `<span class="mvr">${esc(t('signedBy', LT))} ${bar(top)}</span>` : esc(W('adopt')) + ' · '}${rev.elev || 0} m${wx.tempC != null ? ' · ' + esc(W('usual', Math.round(wx.tempC) + '°C')) : ''}<br><button type="button" data-copy title="${esc(W('copy'))}">${coord(mine)}</button></div><div data-sh-msg></div>
      ${alts.map((a, i) => `<button type="button" class="mw" style="min-height:40px" data-alt="${i}"><span><b>${esc(pickName(a.record.name, lg))}</b></span>${bar(vs.find((v) => v.hash === a.hash) || { heads: a.votes, trustHeads: a.votes })}</button>`).join('')}
      <div class="mk-a">${p ? `<button type="button" data-round>${svg(I.round, 18)}${esc(W('round'))}</button>` : ''}${thing ? `<button type="button" data-open>${svg(I.hub, 18)}${esc(W('open'))}</button>` : `<button type="button" data-offer>${svg(I.bag, 18)}${esc(W('offer'))}</button>`}<button type="button" data-way>${svg(I.way, 18)}<span>${esc(W('fromMe'))}</span></button></div>
      <div class="mk-o">${here.map((c, i) => row(c.title, [c.price && c.price.amt != null ? (c.price.cur || '') + ' ' + c.price.amt : c.from != null ? (c.cur || '') + ' ' + c.from : '', c.dist != null ? far(c.dist * 1000) : ''].filter(Boolean).join(' · '), '', `data-mk="${i}"`, `<i style="--c:${c.side === 'ask' ? '#8e4ec6' : '#f76b15'}"></i>`)).join('')}<div data-ab></div></div>`;
    card.hidden = false; card.classList.add('on'); follow(); view.obstacles(); const C = (s) => card.querySelector(s), msg = C('[data-sh-msg]'), say = (s, bad) => { msg.className = bad ? 'err' : ''; msg.textContent = s; };
    C('[data-sh-x]').onclick = close; C('[data-copy]').onclick = () => copy(coord(mine)); for (const b of card.querySelectorAll('[data-mk]')) b.onclick = () => open(['hub', 'poc', 'market'], { cmd: 'open', arg: here[+b.dataset.mk].key });
    if (thing) C('[data-open]').onclick = () => open(thing.path, {}); else C('[data-offer]').onclick = () => open(['hub', 'poc', 'market'], { cmd: 'sell', arg: { at: { lat, lng, label: name } } }); const rd = C('[data-round]'); if (rd) rd.onclick = () => open(['hub', 'consense'], { cmd: 'table', arg: { path: p, title: name } }); C('[data-way]').onclick = (e) => ways(null, mine, 'car', e.currentTarget.lastChild);
    // Naming is signing a version of this path. The same words as somebody else's version are one more signature on it.
    const f = C('form'), inp = f.elements.nm, sign = async (rec) => { try { const r = await service.suggest(rec); if (r && r.ok) { view.relabel(); if (mine === spot) place({ lat, lng, feature: { id: r.id, path: r.path, layer: rec.layer, kind: rec.kind, rank: rec.rank, name: rec.name, label: pickName(rec.name, lg) } }); } else say((r && r.why) || W('failed'), 1); } catch (x) { say(String((x && x.message) || x), 1); } };
    inp.oninput = () => { f.lastChild.hidden = !inp.value.trim() || (inp.value.trim() === name && !(hit && !hit.path)); };
    f.onsubmit = (e) => { e.preventDefault(); const nm = inp.value.trim(), old = det && det.record; if (nm) sign({ id: feature ? feature.id : undefined, kind, at: old ? old.at : { lng, lat }, name: Object.assign({}, feature && feature.name, { [lg]: nm }), rank: feature && feature.rank != null ? feature.rank : 3, layer: (feature && feature.layer) || view.layer(), ref: hit && hit.id ? String(hit.id) : old && old.ref }); };
    for (const b of card.querySelectorAll('[data-alt]')) b.onclick = () => sign(Object.assign({ id: det.id }, alts[+b.dataset.alt].record));
    if (p) { const m = await aboutPart(), h = C('[data-ab]'); if (m && h && mine === spot) { about = m.mount(h, { path: p }); setTimeout(() => mine === spot && follow(), 300); } } else if (raw) C('.mk-o').style.borderTop = here.length ? '' : '0';
  }
  async function copy(s) { try { await navigator.clipboard.writeText(s); tip(W('copied')); } catch { tip(s); } }
  async function ways(a, b, by = 'car', out) {
    if (!a) { if (!me) await locate(true); a = me; } if (!a || !b) return null; let r = null; const s = live('route')[0]; if (s) r = await s.h.call('route', { points: [a, b], by }).catch(() => null);
    way = r ? r.points : [a, b]; paint(); view.fit(way); const text = far(r ? r.meters : metres(a, b)) + (r ? ' · ' + Math.max(1, Math.round(r.seconds / 60)) + ' min' : ''); if (out) out.textContent = text; return r || { meters: Math.round(metres(a, b)), points: way };
  }

  // ---- asking: this device, then what people signed, then whoever was turned on ----
  function typed() {
    const s = q.value.trim(), n = ++seq; if (/^https:\/\/\S{6,}$|^\s*[{[]/.test(s)) { pop.hidden = false; pop.dataset.v = ''; pop.innerHTML = row(W('addSource'), s.slice(0, 80), '', 'data-hi="0"', svg(I.hub)); pop.firstChild.onclick = () => { q.value = ''; seq++; bring(s, s); }; view.obstacles(); return; } if (!s) { pop.hidden = true; view.obstacles(); return; } const mine = service.geocodeNow({ q: s, layer: view.layer(), limit: 6 }), put = (l, done) => { pop.hidden = false; pop.innerHTML = l.map((h, i) => row(h.label, h.sub || (h.source === 'coord' ? '' : t(h.kind, LT)), `<em>${far(metres(rig, h))}</em>`, `data-hi="${i}"`, `<i style="--c:${h.c || (h.source === 'signed' ? '#12a594' : '')}"></i>`)).join('') || (done ? `<div class="mn" style="font-size:14px">${esc(W('none'))}</div>` : ''); for (const e of pop.querySelectorAll('[data-hi]')) e.onclick = () => take(l[+e.dataset.hi]); view.obstacles(); };
    put(mine, false); clearTimeout(typed.t); typed.t = setTimeout(async () => { const near = { lat: rig.lat, lng: rig.lng }, [m, ...o] = await Promise.all([call('market.feed', { q: s, near, km: 20000, remote: false, limit: 4 }).catch(() => null), ...live('search').map((x) => x.h.call('search', { q: s, near, lang: lang(), limit: 6 }).catch(() => []))]); if (n !== seq || dead) return; const all = [...mine, ...((m && m.items) || []).filter((c) => c.at).map((c) => ({ label: c.title, sub: W('market'), lat: +c.at.lat, lng: +c.at.lng, c: '#f76b15', market: c, dist: 2000 })), ...o.flat().filter((x) => x && Number.isFinite(x.lat)).map((x) => Object.assign({ hit: x, c: '#64748b' }, x))]; put(all, true); }, 300);
  }
  const take = (h) => { seq++; clearTimeout(typed.t); pop.hidden = true; q.value = ''; q.blur(); go(h); if (h.market) open(['hub', 'poc', 'market'], { cmd: 'open', arg: h.market.key }); else place({ lat: h.lat, lng: h.lng, feature: h.hit || h.source === 'coord' ? null : h, hit: h.hit || null }); };
  q.oninput = typed; q.onkeydown = (e) => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); const b = pop.querySelector('[data-hi]'); if (b) b.click(); } else if (e.key === 'Escape') { q.value = ''; typed(); } };

  // ---- what I look at ----
  async function lens(force) {
    if (!pop.hidden && pop.dataset.v === 'lens' && !force) { pop.hidden = true; pop.dataset.v = ''; view.obstacles(); return; } await sources(); seq++; pop.dataset.v = 'lens'; pop.hidden = false;
    const g = [{ id: 'earth', n: W('earth') }, ...srcs.flatMap((s) => s.i.layers.map((l) => ({ id: s.key + '#' + l.id, n: /^(street|satellite)$/.test(l.kind) ? W(l.kind) : l.name })))], sw = (on, b, small, attr, c) => row(b, small, '<em></em>', `role="switch" aria-checked="${!!on}" ${attr}`, `<i style="--c:${c}"></i>`);
    pop.innerHTML = `${g.length > 1 ? `<div class="mg">${g.map((x) => `<button type="button" data-base="${esc(x.id)}" class="${S.base === x.id ? 'on' : ''}">${esc(x.n)}</button>`).join('')}</div>` : ''}${sw(S.names, W('names'), '', 'data-sw="names"', '#fff')}${S.names && live('features').length ? `<div class="mg" style="padding-top:0">${Object.keys(LEVELS).map((l) => { const s = srcs.find((x) => x.key === S.by[l] && S.on.includes(x.key)); return `<button type="button" data-lv="${l}" class="${s ? 'on' : ''}">${esc(t(l, LT))} · ${esc(s ? s.i.name : W('consensus'))}</button>`; }).join('')}</div>` : ''}${sw(S.things, W('things'), '', 'data-sw="things"', '#0ea5e9')}${sw(S.market, W('market'), '', 'data-sw="market"', '#f76b15')}${sw(S.topics, W('topics'), '', 'data-sw="topics"', '#12a594')}${sw(S.sun, W('sun'), '', 'data-sw="sun"', '#f5b400')}${srcs.map((s, i) => sw(S.on.includes(s.key), s.i.name, s.i.sees ? W('sees') + W('seesWhat') : '', `data-src="${i}"`, '#64748b')).join('')}${row(W('hub'), '', '', 'data-hub', svg(I.hub))}<div class="mn" data-credits>${esc(CREDITS.join(' · '))}</div>`; view.obstacles();
    const each = (a, f) => { for (const b of pop.querySelectorAll(`[data-${a}]`)) b.onclick = async () => { await f(b.dataset[a]); lens(true); }; };
    each('lv', (l) => { const o = ['', ...live('features').map((s) => s.key)]; S.by[l] = o[(o.indexOf(S.by[l] || '') + 1) % o.length]; keep(); labels(S.names, null); lifeKey = ''; return life(); }); each('base', base); each('src', (v) => turn(srcs[+v], !S.on.includes(srcs[+v].key))); each('sw', (k) => { S[k] = !S[k]; keep(); if (k === 'names') labels(S.names, null); else if (k === 'sun') sun(true); else { lifeKey = ''; life(); } }); pop.querySelector('[data-hub]').onclick = () => { srcs = null; open(['hub', 'hub'], {}); };
  }
  function sun(now) { if (!S.sun) { if (now) globe.setSunDir(null, false), view.touch(); return; } const d = new Date(), y = (d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5, h = d.getUTCHours() + d.getUTCMinutes() / 60, B = 2 * Math.PI * (y - 81) / 365, eq = (9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B)) / 60, la = 23.44 * Math.sin(B) * D, lo = (12 - h - eq) * 15 * D; globe.setSunDir([Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo)], true); view.touch(); }
  const sunT = setInterval(() => sun(false), 60000);
  async function locate(quiet) { try { const p = await kernel.call('geo.once'); me = { lat: p.lat, lng: p.lng }; paint(); if (!quiet) go(Object.assign({ dist: 1800 }, me)); } catch { const P = LT && LT.Place && LT.Place.guess ? LT.Place.guess() : null; if (P && quiet) me = { lat: P.lat, lng: P.lng }; else if (P) go(Object.assign({ dist: 9e5 }, P)); tip(W('noHere')); } }
  $('[data-lens]').onclick = () => lens(); $('[data-here]').onclick = () => locate();
  root.addEventListener('dragover', (e) => e.preventDefault()); root.addEventListener('drop', async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0], u = e.dataTransfer.getData('text/uri-list'); if (f && f.size < 2e6) bring(await f.text(), f.name); else if (u) bring(u, u); });
  const offs = ['place', 'market', 'topic'].map((e) => (kernel && kernel.on ? kernel.on(e, () => { lifeKey = ''; clearTimeout(lifeT); lifeT = setTimeout(life, 800); }) : null));
  (async () => { const p = path(), v = p ? await kernel.db.resolveJSON(p).catch(() => null) : null; if (dead) return; if (v && typeof v === 'object') for (const k of Object.keys(S)) if (v[k] != null && typeof v[k] === typeof S[k]) S[k] = v[k]; if (S.sun) sun(true); labels(S.names, false); if (S.on.length || S.base !== 'earth') { await sources(); for (const s of srcs.filter((x) => S.on.includes(x.key))) await turn(s, true, true); await base(S.base, true); } life(); })();

  return {
    place, close, frame, paint, ways, lens, base, sources, turn, life, bring,
    tap(p, feature) { if (!pop.hidden) { pop.hidden = true; pop.dataset.v = ''; view.obstacles(); return true; } if (!feature && !card.hidden) { close(); return true; } place({ lat: feature ? feature.lat : p.lat, lng: feature ? feature.lng : p.lng, feature }); return true; },
    state: () => ({ base: S.base, sources: S.on.slice(), names: S.names, market: S.market, topics: S.topics, alive: marks.length, at: spot }),
    relang() { q.placeholder = W('search'); if (!card.hidden) close(); },
    destroy() { dead = true; clearInterval(sunT); clearTimeout(saveT); clearTimeout(lifeT); for (const f of offs) if (typeof f === 'function') f(); if (about) about.close(); for (const s of srcs || []) { try { s.h.release(); } catch {} } ground.destroy(); },
  };
}
