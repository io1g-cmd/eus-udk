/* EUS/hub/map/ui.mjs — Standalone /hub/map app + map@1.1 service + embedded view + shared engine.
 *
 * Uses parts/earth-view/rig.mjs (MapRig) and hands.mjs (mapHands) unchanged, and puts every
 * drawing concern behind the small `globe` interface (globe.mjs) so the real terrain engine
 * replaces only globe.mjs next. Plain Earth only. */

import { boundsFromView, MAX_DRAW_LABELS } from './tiles.mjs';
import { NamesStore, DEFAULT_LAYER } from './names.mjs';
import { plainWeatherAt } from './weather.mjs';
import { t, currentLang, pickName, setActiveLang } from './i18n.mjs';
import { createGlobe } from './globe.mjs';

const R_EARTH_M = 6371000;
const D = Math.PI / 180;

function haversineM(a, b) {
  if (!a || !b) return 0;
  const dLat = (Number(b.lat) - Number(a.lat)) * D;
  const dLng = (Number(b.lng) - Number(a.lng)) * D;
  const s1 = Math.sin(dLat / 2), s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(Number(a.lat) * D) * Math.cos(Number(b.lat) * D) * s2 * s2;
  return Math.round(2 * R_EARTH_M * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h)))));
}

function greatCircleWaypoints(from, to, steps = 32) {
  const n = Math.max(2, Math.min(128, Math.floor(Number(steps) || 32)));
  const aLat = Number(from.lat) * D, aLng = Number(from.lng) * D;
  const bLat = Number(to.lat) * D, bLng = Number(to.lng) * D;
  const ax = Math.cos(aLat) * Math.cos(aLng), ay = Math.sin(aLat), az = -Math.cos(aLat) * Math.sin(aLng);
  const bx = Math.cos(bLat) * Math.cos(bLng), by = Math.sin(bLat), bz = -Math.cos(bLat) * Math.sin(bLng);
  const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz));
  const om = Math.acos(dot), sinO = Math.sin(om);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    let x, y, z;
    if (sinO < 1e-6) { x = ax + (bx - ax) * f; y = ay + (by - ay) * f; z = az + (bz - az) * f; }
    else { const k0 = Math.sin((1 - f) * om) / sinO, k1 = Math.sin(f * om) / sinO; x = ax * k0 + bx * k1; y = ay * k0 + by * k1; z = az * k0 + bz * k1; }
    const len = Math.hypot(x, y, z) || 1;
    pts.push({ lat: +(Math.asin(Math.max(-1, Math.min(1, y / len))) / D).toFixed(5), lng: +(Math.atan2(-z / len, x / len) / D).toFixed(5) });
  }
  return pts;
}

function zoomToDistM(zoom) {
  const z = Math.max(1, Math.min(18, Number(zoom) || 3));
  return Math.round(18000000 * Math.pow(0.5, z - 1));
}
function distMToZoom(distM) {
  const d = Math.max(40, Math.min(30000000, Number(distM) || 5000000));
  return +Math.max(1, Math.min(18, 1 + Math.log2(18000000 / d))).toFixed(2);
}

function geodesicRingPoints(center, radiusM, segs = 48) {
  const ang = Math.min(Math.PI * 0.45, radiusM / R_EARTH_M);
  const lat0 = center.lat * D, lng0 = center.lng * D;
  const sin0 = Math.sin(lat0), cos0 = Math.cos(lat0), sinA = Math.sin(ang), cosA = Math.cos(ang);
  const out = [];
  for (let i = 0; i < segs; i++) {
    const brg = (i / segs) * Math.PI * 2;
    const lat = Math.asin(Math.max(-1, Math.min(1, sin0 * cosA + cos0 * sinA * Math.cos(brg))));
    const lng = lng0 + Math.atan2(Math.sin(brg) * sinA * cos0, cosA - sin0 * Math.sin(lat));
    out.push({ lat: +(lat / D).toFixed(5), lng: +(lng / D).toFixed(5) });
  }
  return out;
}

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const WEATHER_ICON = {
  clear: '☀', clear_night: '☾', partly_cloudy: '⛅', cloudy: '☁',
  light_rain: '🌦', rain: '🌧', snow: '❄',
};

const KIND_ICON = {
  city: '◉', town: '◎', village: '○', district: '▣', country: '◈', continent: '◌',
  ocean: '≈', sea: '≈', river: '〰', lake: '◠', water: '≈', mountain: '▲',
  island: '◐', park: '♣', nature: '♣', landmark: '★', building: '■',
  station: '⊞', port: '⚓', airport: '✈', road: '═', bridge: '⌒', square: '□', place: '⌖',
};

/** Create the map@1.1 service API object bound to a kernel + NamesStore + lazy env loader. */
export function createMapService({ kernel, namesStore, getEnvAsync, LT }) {
  const ensureEnv = async () => { try { return await getEnvAsync(); } catch { return null; } };

  return {
    distance(a, b) {
      let p1 = a, p2 = b;
      if (a && typeof a === 'object' && (a.a || a.from) && (a.b || a.to)) { p1 = a.a || a.from; p2 = a.b || a.to; }
      const meters = haversineM(p1, p2);
      return { meters, km: +(meters / 1000).toFixed(3) };
    },
    bounds(input) {
      if (input && typeof input === 'object' && !Array.isArray(input) && input.center) {
        const c = input.center, km = Math.max(0.01, Math.min(20000, Number(input.km) || 1));
        const dLat = km / 111.32;
        const dLng = km / (111.32 * Math.max(0.05, Math.cos((Number(c.lat) || 0) * D)));
        return { south: Math.max(-85, c.lat - dLat), north: Math.min(85, c.lat + dLat), west: c.lng - dLng, east: c.lng + dLng };
      }
      const pts = Array.isArray(input) ? input : (input && Array.isArray(input.points) ? input.points : []);
      if (!pts.length) return { south: -85, west: -180, north: 85, east: 180 };
      let south = 90, north = -90, west = 180, east = -180;
      for (const p of pts) {
        if (!p || !Number.isFinite(Number(p.lat)) || !Number.isFinite(Number(p.lng))) continue;
        const la = Number(p.lat), lo = Number(p.lng);
        if (la < south) south = la; if (la > north) north = la;
        if (lo < west) west = lo; if (lo > east) east = lo;
      }
      return { south, west, north, east };
    },
    async info(pos = {}) {
      const lat = Math.max(-85, Math.min(85, Number(pos.lat) || 0));
      const lng = (((Number(pos.lng) || 0) + 180) % 360 + 360) % 360 - 180;
      const env = await ensureEnv();
      const cell = env && typeof env.at === 'function' ? env.at(lng, lat) : null;
      const weather = plainWeatherAt(env, { lng, lat, alt: cell ? cell.elev : 0, atMs: pos.atMs });
      return {
        role: 'map', v: 1, minor: 1, mode: '3d-globe',
        lat: +lat.toFixed(5), lng: +lng.toFixed(5),
        elev: cell ? Math.round(cell.elev) : 0,
        isLand: cell ? !!cell.isLand : false,
        biome: cell ? String(cell.biome || 'unknown') : 'unknown',
        realm: cell ? String(cell.realm || 'unknown') : 'unknown',
        weather,
      };
    },
    names(q = {}) {
      return namesStore.queryNames(q || {});
    },
    async name(q = {}) {
      return namesStore.getName(q || {});
    },
    async suggest(p = {}) {
      return namesStore.suggest(p || {}, { lang: currentLang(LT) });
    },
    geocode(q) {
      return namesStore.geocode(q, { lang: currentLang(LT) });
    },
    async reverse(pos = {}) {
      const inf = await this.info(pos);
      const nearest = namesStore.nearest(inf.lng, inf.lat, { layer: pos.layer || DEFAULT_LAYER, maxKm: pos.maxKm || 150, lang: pos.lang || currentLang(LT) });
      return Object.assign({}, inf, { nearest });
    },
    route(p = {}) {
      const o = p && typeof p === 'object' ? p : {};
      const from = o.from || o.a, to = o.to || o.b;
      if (!from || !to) throw new Error('route requires {from:{lat,lng}, to:{lat,lng}}');
      const stops = [from, ...(Array.isArray(o.via) ? o.via.slice(0, 16) : []), to];
      const steps = Math.max(2, Math.min(128, Number(o.steps) || 24));
      let meters = 0;
      const points = [];
      for (let i = 0; i < stops.length - 1; i++) {
        meters += haversineM(stops[i], stops[i + 1]);
        const seg = greatCircleWaypoints(stops[i], stops[i + 1], Math.max(4, Math.floor(steps / (stops.length - 1))));
        for (let j = (i > 0 ? 1 : 0); j < seg.length; j++) points.push(seg[j]);
      }
      return { kind: 'great-circle', meters, km: +(meters / 1000).toFixed(3), points };
    },
    async elevation(input) {
      const raw = Array.isArray(input) ? input : (input && Array.isArray(input.points) ? input.points : []);
      const pts = raw.slice(0, 512);
      const env = await ensureEnv();
      return {
        points: pts.map((p) => {
          const lat = Math.max(-85, Math.min(85, Number(p && p.lat) || 0));
          const lng = (((Number(p && p.lng) || 0) + 180) % 360 + 360) % 360 - 180;
          const cell = env && typeof env.at === 'function' ? env.at(lng, lat) : null;
          return { lat: +lat.toFixed(5), lng: +lng.toFixed(5), elev: cell ? Math.round(cell.elev) : 0, isLand: cell ? !!cell.isLand : false };
        }),
      };
    },
  };
}

/**
 * Mount the /hub/map interactive UI (standalone app OR embedded kernel.view('map')).
 */
export function mountMapUI({ kernel, container, LT, target, THREE, MapRig, mapHands, namesStore, service, getEnvAsync, ensureLang }) {
  const vh = (kernel && kernel.viewHost) || (target && target.view && typeof target.view === 'object' ? target.view : null);
  const embedded = !!vh || !!(target && target.view);
  const props = (vh && vh.props) || (target && target.props) || {};
  const emit = (type, data) => { if (vh && typeof vh.send === 'function') vh.send(type, data); };

  const STYLE = `
    .mp{position:relative;width:100%;height:100%;overflow:hidden;background:#050a14;color:#eef4fc;font:14px/1.35 -apple-system,Segoe UI,system-ui,sans-serif;user-select:none;-webkit-user-select:none;touch-action:none}
    .mp *{box-sizing:border-box}
    .mp-gl{position:absolute;inset:0;opacity:0;transition:opacity .35s}
    .mp-gl.on{opacity:1}
    .mp-lbs{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:2}
    .mp-lb{position:absolute;transform:translate(-50%,-50%);display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;background:rgba(7,13,24,.78);border:1px solid rgba(180,215,255,.24);color:#eef5ff;font:600 12px/1.2 -apple-system,Segoe UI,sans-serif;white-space:nowrap;pointer-events:auto;cursor:pointer;backdrop-filter:blur(6px);transition:background .15s}
    .mp-lb:hover{background:rgba(24,48,84,.92)}
    .mp-lb[data-r="0"]{font-size:13px;font-weight:700;border-color:rgba(255,205,120,.45)}
    .mp-lb[data-src="signed"]{border-color:rgba(80,225,180,.55)}
    .mp-lb i{font-style:normal;opacity:.75;font-size:11px}
    .mp-top{position:absolute;left:10px;right:10px;top:10px;z-index:5;display:flex;gap:8px;align-items:center;pointer-events:none}
    .mp-top>*{pointer-events:auto}
    .mp-srch{position:relative;flex:1;max-width:360px}
    .mp-srch input{width:100%;height:42px;border-radius:21px;border:1px solid rgba(180,215,255,.25);background:rgba(9,16,30,.86);backdrop-filter:blur(10px);color:#f3f7ff;padding:0 16px 0 38px;font:500 16px/1 -apple-system,Segoe UI,sans-serif;outline:none}
    .mp-srch input::placeholder{color:#8fa6c4}
    .mp-srch .ico{position:absolute;left:13px;top:50%;transform:translateY(-50%);opacity:.75;pointer-events:none}
    .mp-res{position:absolute;left:0;right:0;top:48px;background:rgba(10,18,32,.96);border:1px solid rgba(180,215,255,.2);border-radius:16px;overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,.45);display:none;max-height:280px;overflow-y:auto}
    .mp-res.on{display:block}
    .mp-res button{display:flex;align-items:center;gap:10px;width:100%;padding:10px 14px;border:0;border-bottom:1px solid rgba(255,255,255,.06);background:none;color:#eef4fc;text-align:left;cursor:pointer;font:500 14px/1.3 inherit}
    .mp-res button:hover{background:rgba(255,255,255,.08)}
    .mp-res small{margin-left:auto;color:#8fa6c4;font-size:12px}
    .mp-chip{height:42px;padding:0 14px;border-radius:21px;border:1px solid rgba(180,215,255,.25);background:rgba(9,16,30,.86);backdrop-filter:blur(10px);color:#eef4fc;font:600 13px/1 inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
    .mp-ctl{position:absolute;right:10px;bottom:18px;z-index:5;display:flex;flex-direction:column;gap:7px}
    .mp-ctl button{width:42px;height:42px;border-radius:14px;border:1px solid rgba(180,215,255,.24);background:rgba(9,16,30,.86);backdrop-filter:blur(10px);color:#eef4fc;font:700 18px/1 sans-serif;cursor:pointer;display:grid;place-items:center}
    .mp-sh{position:absolute;left:10px;right:10px;bottom:10px;z-index:6;max-width:440px;background:rgba(10,18,32,.95);backdrop-filter:blur(14px);border:1px solid rgba(180,215,255,.22);border-radius:20px;padding:14px 16px;box-shadow:0 14px 40px rgba(0,0,0,.55);display:none;color:#eef4fc}
    .mp-sh.on{display:block}
    @media (min-width:720px){.mp-sh{left:14px;right:auto;bottom:14px;width:390px}}
    .mp-sh-hd{display:flex;align-items:flex-start;gap:10px}
    .mp-sh-hd b{font-size:18px;line-height:1.2;word-break:break-word}
    .mp-sh-hd small{display:block;color:#93acc9;font-size:12px;margin-top:2px}
    .mp-sh-x{margin-left:auto;width:32px;height:32px;border-radius:50%;border:0;background:rgba(255,255,255,.1);color:#eef4fc;font-size:16px;cursor:pointer;flex:none}
    .mp-wx{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0 8px;font-size:13px;color:#c7dbf2}
    .mp-wx span{background:rgba(255,255,255,.07);padding:4px 9px;border-radius:10px}
    .mp-alts{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
    .mp-alts button{border:1px solid rgba(180,215,255,.24);background:rgba(255,255,255,.07);color:#dceaff;border-radius:999px;padding:4px 10px;font-size:12px;cursor:pointer}
    .mp-row{display:flex;gap:6px;margin-top:10px}
    .mp-row input{flex:1;min-width:0;height:40px;border-radius:12px;border:1px solid rgba(180,215,255,.25);background:rgba(255,255,255,.08);color:#fff;padding:0 12px;font:500 16px/1 inherit;outline:none}
    .mp-row select{height:40px;border-radius:12px;border:1px solid rgba(180,215,255,.25);background:#101c31;color:#fff;padding:0 8px;font:500 13px/1 inherit}
    .mp-row button,.mp-btn{height:40px;padding:0 14px;border-radius:12px;border:0;background:#1a73e8;color:#fff;font:700 14px/1 inherit;cursor:pointer;white-space:nowrap}
    .mp-btn.sec{background:rgba(255,255,255,.11);color:#e6f0ff}
    .mp-msg{margin-top:6px;font-size:12px;color:#8ee4c8;min-height:16px}
    .mp-msg.err{color:#ff9494}
    .mp-menu{position:absolute;right:10px;top:58px;z-index:7;background:rgba(10,18,32,.96);border:1px solid rgba(180,215,255,.24);border-radius:14px;padding:6px;display:none;min-width:140px;box-shadow:0 10px 30px rgba(0,0,0,.5)}
    .mp-menu.on{display:grid;gap:4px}
    .mp-menu button{border:0;background:none;color:#eef4fc;padding:8px 12px;border-radius:10px;text-align:left;cursor:pointer;font:600 13px/1 inherit}
    .mp-menu button.on{background:rgba(26,115,232,.35);color:#fff}
  `;

  container.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;margin:0;padding:0;';
  container.innerHTML = `<style>${STYLE}</style>
    <div class="mp">
      <div class="mp-gl" data-gl></div>
      <div class="mp-lbs" data-lbs></div>
      ${embedded && !props.chrome ? '' : `
      <div class="mp-top">
        <div class="mp-srch">
          <span class="ico" aria-hidden="true">⌕</span>
          <input type="search" data-q autocomplete="off" placeholder="${esc(t('search', LT))}" aria-label="${esc(t('search', LT))}">
          <div class="mp-res" data-res></div>
        </div>
        <button type="button" class="mp-chip" data-layer-btn><span>▤</span><b data-layer-txt>${esc(t('today', LT))}</b></button>
      </div>
      <div class="mp-menu" data-layer-menu></div>
      `}
      <div class="mp-ctl">
        <button type="button" data-zin aria-label="Zoom in">+</button>
        <button type="button" data-zout aria-label="Zoom out">−</button>
        <button type="button" data-north aria-label="North">⌖</button>
      </div>
      <div class="mp-sh" data-sheet></div>
    </div>`;

  const rootEl = container.querySelector('.mp');
  const glEl = container.querySelector('[data-gl]');
  const lbsEl = container.querySelector('[data-lbs]');
  const sheetEl = container.querySelector('[data-sheet]');

  let envRef = null;
  const startLat = props.center && Number.isFinite(Number(props.center.lat)) ? Number(props.center.lat) : 22.3;
  const startLng = props.center && Number.isFinite(Number(props.center.lng)) ? Number(props.center.lng) : 114.17;
  const startDist = props.dist != null ? Number(props.dist) : zoomToDistM(props.zoom != null ? props.zoom : 3.2);

  let globe = null;
  const rig = new MapRig({
    lng: startLng,
    lat: startLat,
    dist: startDist,
    fov: 58,
    elev: (lng, lat) => (globe && typeof globe.elevationAt === 'function' ? globe.elevationAt(lng, lat) : (envRef && typeof envRef.at === 'function' ? Math.max(0, envRef.at(lng, lat).elev) : 0)),
  });
  globe = createGlobe(THREE, { env: envRef });
  globe.mount(glEl, { fov: 58 });
  globe.setCamera(rig);

  let activeLayer = String(props.layer || DEFAULT_LAYER);
  let activeOverlays = [];
  let rotationLocked = !!props.lockRotation;
  let visibleLabels = [];
  let labelNodes = [];
  let lastViewSig = '';
  let lastSettleAt = 0;
  let wasMoving = false;
  let rafId = 0;
  let prevT = performance.now();
  let destroyed = false;
  let hoverT = 0;
  let longPressTimer = 0;
  let customMarkers = Array.isArray(props.markers) ? props.markers.slice() : (Array.isArray(props.pins) ? props.pins.slice() : []);
  let customLines = Array.isArray(props.lines) ? props.lines.slice() : (Array.isArray(props.route) ? [{ points: props.route }] : []);
  let customAreas = Array.isArray(props.areas) ? props.areas.slice() : [];

  if (customMarkers.length) globe.setMarkers(customMarkers);
  if (customLines.length) globe.setLines(customLines);
  if (customAreas.length) globe.setAreas(customAreas);
  if (props.radius) {
    const rM = Number(typeof props.radius === 'object' ? (props.radius.radiusM ?? props.radius.meters ?? (props.radius.km * 1000)) : props.radius);
    if (Number.isFinite(rM) && rM > 0) {
      const c = (typeof props.radius === 'object' && props.radius.lat != null) ? props.radius : { lat: startLat, lng: startLng };
      globe.setAreas([{ points: geodesicRingPoints(c, rM), colour: '#ffd166' }]);
    }
  }

  function currentBounds() {
    const sz = globe.size;
    return boundsFromView(rig.lng, rig.lat, rig.dist, sz.width / Math.max(1, sz.height), rig.fov);
  }

  function viewPayload(phase) {
    return {
      phase,
      lat: +rig.lat.toFixed(5),
      lng: +rig.lng.toFixed(5),
      zoom: distMToZoom(rig.dist),
      dist: Math.round(rig.dist),
      az: +rig.az.toFixed(4),
      pol: +rig.pol.toFixed(4),
      bounds: currentBounds(),
    };
  }

  const labelSizeCache = new Map(); // `${rank}|${label}` -> { w, h } measured once, zero layout reads per frame
  let obstacleRects = [];           // cached chrome + open sheet rects relative to rootEl (updated on resize / sheet toggle)

  function updateObstacles() {
    const rects = [];
    const base = rootEl.getBoundingClientRect();
    if (!base.width || !base.height) { obstacleRects = rects; return; }
    const pad = 6;
    const addEl = (sel) => {
      const el = container.querySelector(sel);
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      rects.push([r.left - base.left - pad, r.top - base.top - pad, r.right - base.left + pad, r.bottom - base.top + pad]);
    };
    addEl('.mp-srch');
    addEl('[data-layer-btn]');
    addEl('.mp-ctl');
    if (sheetEl && sheetEl.classList.contains('on')) addEl('[data-sheet]');
    obstacleRects = rects;
  }

  /** Re-query local TileIndex ONLY when view changes (zero reads per animation frame!). */
  function refreshLabels(force = false) {
    const b = currentBounds();
    const z = distMToZoom(rig.dist);
    const lang = currentLang(LT);
    const sig = `${lang}|${activeLayer}|${activeOverlays.join(',')}|${z.toFixed(1)}|${b.south.toFixed(1)},${b.west.toFixed(1)},${b.north.toFixed(1)},${b.east.toFixed(1)}`;
    if (!force && sig === lastViewSig) return;
    lastViewSig = sig;
    const layers = activeOverlays.length ? [activeLayer, ...activeOverlays] : null;
    const q = namesStore.queryNames({ bounds: b, zoom: z, layer: activeLayer, layers, lang, limit: MAX_DRAW_LABELS });
    visibleLabels = q.items;

    // Rebuild label DOM pool (<= 60 items); measure each uncached label ONCE (exact CJK/proportional width!)
    lbsEl.innerHTML = '';
    labelNodes = [];
    const toMeasure = [];
    for (let i = 0; i < visibleLabels.length; i++) {
      const it = visibleLabels[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mp-lb';
      btn.dataset.r = String(it.rank);
      btn.dataset.src = it.source || 'seed';
      btn.dataset.id = it.id;
      btn.dataset.lng = String(it.lng);
      btn.dataset.lat = String(it.lat);
      btn.innerHTML = `<i>${KIND_ICON[it.kind] || '⌖'}</i><span>${esc(it.label)}</span>`;
      btn.onclick = (ev) => {
        ev.stopPropagation();
        emit('select', { id: it.id, lat: it.lat, lng: it.lng, label: it.label, kind: it.kind, path: it.path });
        if (!embedded || props.chrome) openSheet({ lat: it.lat, lng: it.lng, feature: it });
      };
      lbsEl.appendChild(btn);
      const ck = `${it.rank}|${it.label}`;
      const cached = labelSizeCache.get(ck);
      const node = { it, el: btn, w: cached ? cached.w : 0, h: cached ? cached.h : 0, ck };
      labelNodes.push(node);
      if (!cached) toMeasure.push(node);
    }
    // Single batched read for any newly seen label strings (zero layout reads during animation frames!)
    if (toMeasure.length) {
      for (let i = 0; i < toMeasure.length; i++) {
        const n = toMeasure[i];
        const w = Math.max(36, n.el.offsetWidth || 64);
        const h = Math.max(20, n.el.offsetHeight || 24);
        n.w = w; n.h = h;
        labelSizeCache.set(n.ck, { w, h });
      }
      if (labelSizeCache.size > 4000) labelSizeCache.clear();
    }
    updateObstacles();
    positionLabels();
    emit('names', {
      layer: activeLayer,
      count: visibleLabels.length,
      items: visibleLabels.map((x) => ({ id: x.id, label: x.label, kind: x.kind, lat: x.lat, lng: x.lng, rank: x.rank, path: x.path })),
    });
  }

  /**
   * Project cached <= 60 labels to screen pixels with ZERO DOM layout reads per frame:
   *   - Keeps top search bar, layer chip, zoom controls, and open sheet completely clear
   *   - Steps labels aside (above/below) from custom marker discs so markers are never covered
   *   - Uses exact cached measured width/height per label (accurate for CJK & Latin)
   */
  function positionLabels() {
    const sz = globe.size;
    const boxes = obstacleRects.slice();
    const markerBoxes = [];
    for (let i = 0; i < customMarkers.length; i++) {
      const m = customMarkers[i];
      if (!m || !Number.isFinite(Number(m.lat)) || !Number.isFinite(Number(m.lng))) continue;
      const mp = globe.project(Number(m.lng), Number(m.lat));
      if (!mp.visible) continue;
      const mr = 20;
      const mb = [mp.x - mr, mp.y - mr, mp.x + mr, mp.y + mr];
      boxes.push(mb);
      markerBoxes.push(mb);
    }

    const overlaps = (x0, y0, x1, y1) => {
      if (x0 < 4 || y0 < 4 || x1 > sz.width - 4 || y1 > sz.height - 4) return true;
      for (let j = 0; j < boxes.length; j++) {
        const bx = boxes[j];
        if (x0 < bx[2] && x1 > bx[0] && y0 < bx[3] && y1 > bx[1]) return true;
      }
      return false;
    };

    for (let i = 0; i < labelNodes.length; i++) {
      const { it, el, w, h } = labelNodes[i];
      const p = globe.project(it.lng, it.lat);
      if (!p.visible) { el.style.display = 'none'; continue; }
      const bw = w || 64, bh = h || 24;
      // Candidate positions: centered, then stepped above/below/right/left to dodge markers or chrome!
      const offsets = markerBoxes.length ? [[0, 0], [0, -(bh / 2 + 24)], [0, bh / 2 + 24], [bw / 2 + 24, 0], [-(bw / 2 + 24), 0]] : [[0, 0]];
      let placed = null;
      for (let oi = 0; oi < offsets.length; oi++) {
        const cx = p.x + offsets[oi][0], cy = p.y + offsets[oi][1];
        const x0 = cx - bw / 2, y0 = cy - bh / 2, x1 = x0 + bw, y1 = y0 + bh;
        if (!overlaps(x0, y0, x1, y1)) { placed = { cx, cy, x0, y0, x1, y1 }; break; }
      }
      if (!placed) { el.style.display = 'none'; continue; }
      boxes.push([placed.x0 - 3, placed.y0 - 3, placed.x1 + 3, placed.y1 + 3]);
      el.style.display = '';
      el.style.left = placed.cx.toFixed(1) + 'px';
      el.style.top = placed.cy.toFixed(1) + 'px';
    }
  }

  // ---- Standalone bottom sheet: inspect place, weather, signers, competing names, 1-line add/correct ----
  async function openSheet({ lat, lng, feature = null }) {
    if (!sheetEl) return;
    sheetEl.classList.add('on');
    const lang = currentLang(LT);
    const rev = await service.reverse({ lat, lng, layer: activeLayer, lang }).catch(() => ({ lat, lng, elev: 0, isLand: false, weather: plainWeatherAt(envRef, { lng, lat }) }));
    const det = feature ? await service.name({ id: feature.id, path: feature.path, layer: feature.layer || activeLayer }).catch(() => null) : null;
    const title = feature ? (feature.label || pickName(feature.name, lang)) : (rev.isLand ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : t('ocean', LT));
    const sub = `${lat.toFixed(4)}, ${lng.toFixed(4)} · ${rev.elev} m${feature ? ' · ' + t(feature.kind, LT) : ''}`;
    const wx = rev.weather || {};
    const wxIcon = WEATHER_ICON[wx.condition] || '☀';
    const alts = (det && det.alternatives) || [];
    const signCount = det && det.signers ? det.signers.length : 0;

    const kinds = ['landmark', 'city', 'town', 'place', 'nature', 'water', 'road'];
    const curKind = (feature && feature.kind) || 'landmark';
    const curName = feature ? (pickName(feature.name, lang) || '') : '';

    sheetEl.innerHTML = `
      <div class="mp-sh-hd">
        <div><b>${esc(title)}</b><small>${esc(sub)}</small></div>
        <button type="button" class="mp-sh-x" data-sh-x aria-label="Close">✕</button>
      </div>
      <div class="mp-wx">
        <span>${wxIcon} ${wx.tempC != null ? wx.tempC + '°C' : ''}</span>
        <span>💧 ${wx.humidity != null ? wx.humidity + '%' : ''}</span>
        <span>💨 ${wx.windKmh != null ? wx.windKmh + ' km/h' : ''}</span>
        <span>${signCount ? esc(t('signedBy', LT)) + ' ' + signCount : esc(t('seed', LT))}</span>
      </div>
      ${alts.length ? `<div class="mp-alts"><small style="width:100%;color:#93acc9">${esc(t('other', LT))}</small>${alts.map((a, i) => `<button type="button" data-alt="${i}">${esc(pickName(a.record.name, lang))} (${a.votes})</button>`).join('')}</div>` : ''}
      <form class="mp-row" data-suggest-form>
        <input type="text" name="nm" maxlength="100" value="${esc(curName)}" placeholder="${esc(t('add', LT))}" aria-label="${esc(t('name', LT))}">
        <select name="kd" aria-label="Kind">${kinds.map((k) => `<option value="${k}"${k === curKind ? ' selected' : ''}>${esc(t(k, LT))}</option>`).join('')}</select>
        <button type="submit">${esc(t('save', LT))}</button>
      </form>
      ${det && det.path ? `<div class="mp-row" style="margin-top:8px"><button type="button" class="mp-btn sec" data-discuss style="flex:1">💬 ${esc(t('discuss', LT))}</button></div>` : ''}
      <div class="mp-msg" data-sh-msg></div>
    `;

    sheetEl.querySelector('[data-sh-x]').onclick = () => { sheetEl.classList.remove('on'); updateObstacles(); positionLabels(); };
    for (const b of sheetEl.querySelectorAll('[data-alt]')) {
      b.onclick = () => {
        const alt = alts[+b.dataset.alt];
        if (!alt) return;
        const inp = sheetEl.querySelector('input[name=nm]');
        if (inp) inp.value = pickName(alt.record.name, lang);
      };
    }
    const discBtn = sheetEl.querySelector('[data-discuss]');
    if (discBtn && det && det.path) {
      discBtn.onclick = () => {
        // Open existing ConSense about screen for this exact place path (not rebuilt!)
        if (kernel && typeof kernel.call === 'function') {
          kernel.call('shell.open', [['hub', 'consense'], { cmd: 'about', arg: det.path }]).catch(() => {});
        }
      };
    }
    updateObstacles();
    positionLabels();
    const form = sheetEl.querySelector('[data-suggest-form]');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const nm = form.elements.nm.value.trim();
      const kd = form.elements.kd.value;
      const msgEl = sheetEl.querySelector('[data-sh-msg]');
      if (!nm) return;
      try {
        // Sign ONLY the reader's language so signing zh-tw never replaces what an English reader sees!
        const res = await service.suggest({
          id: feature ? feature.id : undefined,
          kind: kd,
          at: { lng, lat },
          name: { [lang]: nm },
          rank: feature ? feature.rank : (kd === 'city' ? 1 : kd === 'town' ? 2 : 3),
          layer: activeLayer,
        });
        if (res && res.ok) {
          msgEl.className = 'mp-msg';
          msgEl.textContent = t('done', LT) + ' · ' + nm;
          const head = sheetEl.querySelector('.mp-sh-hd b');
          if (head) head.textContent = nm;
          refreshLabels(true);
        } else {
          msgEl.className = 'mp-msg err';
          msgEl.textContent = (res && res.why) || 'Cancelled';
        }
      } catch (err) {
        msgEl.className = 'mp-msg err';
        msgEl.textContent = String((err && err.message) || err);
      }
    };
  }

  // ---- Wire mapHands (principal's one set of hands, unchanged!) ----
  const hands = mapHands(glEl, rig, {
    on: () => !destroyed,
    tap(cx, cy) {
      const rect = glEl.getBoundingClientRect();
      const x = cx - rect.left, y = cy - rect.top;
      const picked = globe.pick(x, y);
      if (!picked) return;
      if (picked.kind === 'marker') {
        const m = picked.marker;
        emit('select', { id: m.id, lat: m.lat, lng: m.lng, label: m.label || '' });
        emit('press', { lat: m.lat, lng: m.lng, alt: picked.alt, x, y, feature: m });
        return;
      }
      const near = namesStore.nearest(picked.lng, picked.lat, { layer: activeLayer, maxKm: Math.max(1, rig.dist / 80000) });
      const feat = near && near.distM < Math.max(500, rig.dist * 0.03) ? near : null;
      emit('pick', { lat: picked.lat, lng: picked.lng, alt: picked.alt });
      emit('press', { lat: picked.lat, lng: picked.lng, alt: picked.alt, x, y, feature: feat });
      if (!embedded || props.chrome) openSheet({ lat: picked.lat, lng: picked.lng, feature: feat });
    },
  });

  // Hover & longpress events on the canvas
  glEl.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || !vh) return;
    const now = performance.now();
    if (now - hoverT < 80) return;
    hoverT = now;
    const rect = glEl.getBoundingClientRect();
    const hit = globe.pick(e.clientX - rect.left, e.clientY - rect.top);
    if (hit) emit('hover', { lat: hit.lat, lng: hit.lng, alt: hit.alt, feature: hit.marker || null });
  });
  glEl.addEventListener('pointerdown', (e) => {
    clearTimeout(longPressTimer);
    const sx = e.clientX, sy = e.clientY;
    longPressTimer = setTimeout(() => {
      const rect = glEl.getBoundingClientRect();
      const hit = globe.pick(sx - rect.left, sy - rect.top);
      if (hit) emit('longpress', { lat: hit.lat, lng: hit.lng, alt: hit.alt, x: sx - rect.left, y: sy - rect.top, feature: hit.marker || null });
    }, 520);
  });
  const cancelLP = () => clearTimeout(longPressTimer);
  glEl.addEventListener('pointerup', cancelLP);
  glEl.addEventListener('pointercancel', cancelLP);

  // ---- Search & Layer switcher (standalone chrome) ----
  const qInput = container.querySelector('[data-q]');
  const resBox = container.querySelector('[data-res]');
  if (qInput && resBox) {
    let qt = 0;
    const paintRes = () => {
      const q = qInput.value.trim();
      if (!q) { resBox.classList.remove('on'); resBox.innerHTML = ''; return; }
      const hits = service.geocode({ q, layer: activeLayer, limit: 8 });
      if (!hits.length) { resBox.classList.remove('on'); return; }
      resBox.innerHTML = hits.map((h, i) => `<button type="button" data-hi="${i}"><span>${KIND_ICON[h.kind] || '⌖'}</span><b>${esc(h.label)}</b><small>${h.lat.toFixed(2)}, ${h.lng.toFixed(2)}</small></button>`).join('');
      resBox.classList.add('on');
      for (const b of resBox.querySelectorAll('[data-hi]')) {
        b.onclick = () => {
          const h = hits[+b.dataset.hi];
          resBox.classList.remove('on');
          qInput.value = h.label;
          const dist = h.rank <= 0 ? 4e6 : h.rank === 1 ? 1.2e6 : h.rank === 2 ? 2.5e5 : 3e4;
          rig.flyTo({ lng: h.lng, lat: h.lat, dist });
          namesStore.prefetchFor(h.lng, h.lat, dist);
          openSheet({ lat: h.lat, lng: h.lng, feature: h });
        };
      }
    };
    qInput.addEventListener('input', () => { clearTimeout(qt); qt = setTimeout(paintRes, 80); });
    qInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        paintRes();
        const first = resBox.querySelector('[data-hi]');
        if (first) first.click();
      } else if (e.key === 'Escape') { resBox.classList.remove('on'); }
    });
  }

  const layerBtn = container.querySelector('[data-layer-btn]');
  const layerMenu = container.querySelector('[data-layer-menu]');
  const layerTxt = container.querySelector('[data-layer-txt]');
  if (layerBtn && layerMenu) {
    layerBtn.onclick = () => {
      const list = namesStore.listLayers();
      layerMenu.innerHTML = list.map((l) => `<button type="button" data-ly="${esc(l)}" class="${l === activeLayer ? 'on' : ''}">${esc(l === DEFAULT_LAYER ? t('today', LT) : l)}</button>`).join('');
      layerMenu.classList.toggle('on');
      for (const b of layerMenu.querySelectorAll('[data-ly]')) {
        b.onclick = () => {
          activeLayer = b.dataset.ly;
          if (layerTxt) layerTxt.textContent = activeLayer === DEFAULT_LAYER ? t('today', LT) : activeLayer;
          layerMenu.classList.remove('on');
          refreshLabels(true);
        };
      }
    };
  }

  // ---- Zoom / North buttons ----
  container.querySelector('[data-zin]').onclick = () => { rig.zoom(0.5); };
  container.querySelector('[data-zout]').onclick = () => { rig.zoom(2.0); };
  container.querySelector('[data-north]').onclick = () => { rig.flyTo({ lng: rig.lng, lat: rig.lat, dist: rig.dist, az: 0, pol: 0.25, ms: 350 }); };

  // ---- Main animation loop (ZERO ledger reads per frame!) ----
  let lastFrameSig = '';
  function tick(now) {
    if (destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - prevT) / 1000));
    prevT = now;
    if (rotationLocked && rig.az !== 0) rig.az = 0;
    const moving = rig.update(dt);
    const fsig = `${rig.lng.toFixed(5)},${rig.lat.toFixed(5)},${rig.dist.toFixed(1)},${rig.az.toFixed(4)},${rig.pol.toFixed(4)}`;
    if (fsig !== lastFrameSig) {
      lastFrameSig = fsig;
      globe.setCamera(rig);
      positionLabels();
      if (moving) {
        if (!wasMoving) emit('view', viewPayload('change'));
        wasMoving = true;
      }
      if (now - lastSettleAt > 180) {
        lastSettleAt = now;
        refreshLabels(false);
      }
    } else if (typeof globe.needsRender === 'function' && globe.needsRender()) {
      globe.setCamera(rig);
      positionLabels();
    }
    if (wasMoving && !moving) {
      wasMoving = false;
      refreshLabels(false);
      emit('view', viewPayload('settled'));
      emit('move', { lat: +rig.lat.toFixed(5), lng: +rig.lng.toFixed(5), zoom: distMToZoom(rig.dist), dist: Math.round(rig.dist), bounds: currentBounds() });
    }
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { globe.resize(); updateObstacles(); positionLabels(); }) : null;
  if (ro) ro.observe(container);

  // Live language switching: query host kernel lang.get, load reader's language pack lazily, repaint chrome + labels!
  const applyLangChange = async (evLang) => {
    if (destroyed) return;
    let raw = typeof evLang === 'string' ? evLang : (evLang && (evLang.code || evLang.lang)) || '';
    if (!raw && kernel && typeof kernel.call === 'function') {
      raw = await kernel.call('lang.get').catch(() => '');
    }
    if (raw) setActiveLang(raw);
    const lang = currentLang(LT);
    if (typeof ensureLang === 'function') await ensureLang(lang).catch(() => {});
    if (qInput) { qInput.placeholder = t('search', LT); qInput.setAttribute('aria-label', t('search', LT)); }
    if (layerTxt && activeLayer === DEFAULT_LAYER) layerTxt.textContent = t('today', LT);
    updateObstacles();
    refreshLabels(true);
  };
  const offLangs = [];
  if (kernel && typeof kernel.on === 'function') {
    const off1 = kernel.on('lang', applyLangChange);
    if (typeof off1 === 'function') offLangs.push(off1);
  }
  if (LT && LT.Lang && typeof LT.Lang.onChange === 'function') {
    const off2 = LT.Lang.onChange(applyLangChange);
    if (typeof off2 === 'function') offLangs.push(off2);
  }
  const onStorage = (e) => { if (e && e.key === 'eus-lang') applyLangChange(); };
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('storage', onStorage);
    offLangs.push(() => window.removeEventListener('storage', onStorage));
  }

  // Hydrate plain Earth topography/biomes asynchronously (never blocks first paint!)
  getEnvAsync().then((env) => {
    if (destroyed || !env) return;
    envRef = env;
    globe.setEnv(env);
    rig.touch();
  }).catch(() => {});

  // ---- Wire map@1.1 view.in commands ----
  function handleFit(d) {
    const pts = Array.isArray(d && d.points) ? d.points : (Array.isArray(d) ? d : null);
    let b = d && d.bounds ? d.bounds : (pts && pts.length ? service.bounds(pts) : null);
    if (!b) return;
    const cLat = (b.south + b.north) / 2;
    const cLng = (b.west + b.east) / 2;
    const spanM = Math.max(400, haversineM({ lat: b.south, lng: b.west }, { lat: b.north, lng: b.east }));
    rig.flyTo({ lng: cLng, lat: cLat, dist: Math.min(2.5e7, Math.max(600, spanM * 1.35)), ms: d && d.ms != null ? d.ms : 450 });
    namesStore.prefetchFor(cLng, cLat, Math.min(2.5e7, spanM * 1.35));
  }

  if (vh && typeof vh.on === 'function') {
    vh.on('setCenter', (d) => {
      if (!d || typeof d.lat !== 'number' || typeof d.lng !== 'number') return;
      const dist = d.dist != null ? Number(d.dist) : (d.zoom != null ? zoomToDistM(d.zoom) : rig.dist);
      rig.set({ lng: d.lng, lat: d.lat, dist });
      globe.setCamera(rig); refreshLabels(true);
      emit('move', { lat: +rig.lat.toFixed(5), lng: +rig.lng.toFixed(5), zoom: distMToZoom(rig.dist), dist: Math.round(rig.dist), bounds: currentBounds() });
    });
    vh.on('setZoom', (d) => {
      const z = Number(d && typeof d === 'object' ? (d.zoom ?? d.z) : d);
      if (!Number.isFinite(z)) return;
      rig.set({ dist: zoomToDistM(z) });
      globe.setCamera(rig); refreshLabels(true);
    });
    vh.on('flyTo', (d) => {
      if (!d || typeof d.lat !== 'number' || typeof d.lng !== 'number') return;
      const dist = d.dist != null ? Number(d.dist) : (d.zoom != null ? zoomToDistM(d.zoom) : rig.dist);
      rig.flyTo({ lng: d.lng, lat: d.lat, dist, az: d.az, pol: d.pol, ms: d.ms });
      namesStore.prefetchFor(d.lng, d.lat, dist);
    });
    vh.on('setLayer', async (d) => {
      const next = typeof d === 'string' ? d : (d && d.layer ? String(d.layer) : DEFAULT_LAYER);
      activeLayer = next;
      if (d && Array.isArray(d.overlays)) {
        activeOverlays = [];
        for (const ov of d.overlays) {
          if (ov && ov.id && ov.root) { await namesStore.addLayer(ov.id, ov.root).catch(() => {}); activeOverlays.push(ov.id); }
        }
      }
      if (layerTxt) layerTxt.textContent = activeLayer === DEFAULT_LAYER ? t('today', LT) : activeLayer;
      refreshLabels(true);
    });
    vh.on('setPins', (d) => {
      customMarkers = Array.isArray(d && d.pins) ? d.pins.slice() : (Array.isArray(d) ? d.slice() : []);
      globe.setMarkers(customMarkers);
      positionLabels();
    });
    vh.on('setMarkers', (d) => {
      customMarkers = Array.isArray(d && d.markers) ? d.markers.slice() : (Array.isArray(d) ? d.slice() : []);
      globe.setMarkers(customMarkers);
      positionLabels();
    });
    vh.on('setRoute', (d) => {
      const pts = Array.isArray(d && d.points) ? d.points : (Array.isArray(d && d.route) ? d.route : (Array.isArray(d) ? d : []));
      customLines = pts.length >= 2 ? [{ points: pts, colour: '#5ee0ff' }] : [];
      globe.setLines(customLines);
    });
    vh.on('setLines', (d) => {
      customLines = Array.isArray(d && d.lines) ? d.lines.slice() : (Array.isArray(d) ? d.slice() : []);
      globe.setLines(customLines);
    });
    vh.on('setAreas', (d) => {
      customAreas = Array.isArray(d && d.areas) ? d.areas.slice() : (Array.isArray(d) ? d.slice() : []);
      globe.setAreas(customAreas);
    });
    vh.on('setRadius', (d) => {
      if (!d) { customAreas = []; globe.setAreas([]); return; }
      const rM = Number(typeof d === 'object' ? (d.radiusM ?? d.meters ?? (d.km * 1000)) : d);
      if (!Number.isFinite(rM) || rM <= 0) return;
      const c = (typeof d === 'object' && d.lat != null) ? d : { lat: rig.lat, lng: rig.lng };
      customAreas = [{ points: geodesicRingPoints(c, rM), colour: '#ffd166' }];
      globe.setAreas(customAreas);
    });
    vh.on('fit', handleFit);
    vh.on('lockRotation', (d) => {
      rotationLocked = typeof d === 'boolean' ? d : !!(d && d.locked);
      if (rotationLocked) rig.az = 0;
    });
    vh.on('resize', () => { globe.resize(); positionLabels(); });
  }

  refreshLabels(true);
  namesStore._onChange = () => { if (!destroyed) refreshLabels(true); };
  // The ground is shown once it is the real one, never the bare noise under it.
  Promise.resolve(globe.ready).catch(() => false).then(() => setTimeout(() => glEl.classList.add('on'), 200));
  emit('ready', { role: 'map', v: 1, minor: 1, fallback: false, mode: '3d-globe', center: { lat: +rig.lat.toFixed(5), lng: +rig.lng.toFixed(5) }, zoom: distMToZoom(rig.dist), layer: activeLayer });

  const uiApi = {
    rig, globe, hands, service, namesStore,
    refreshLabels, openSheet, applyLangChange,
    setChromeVisible(on) {
      const disp = on ? '' : 'none';
      for (const sel of ['.mp-top', '.mp-ctl', '[data-lbs]', '[data-sheet]']) {
        const el = container.querySelector(sel);
        if (el) el.style.display = disp;
      }
    },
    getState: () => viewPayload(rig.still ? 'settled' : 'change'),
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(longPressTimer);
      for (const fn of offLangs) { try { fn(); } catch {} }
      if (ro) ro.disconnect();
      hands.destroy();
      globe.destroy();
    },
  };
  if (typeof window !== 'undefined') window.__eusMap = uiApi;
  return uiApi;
}
