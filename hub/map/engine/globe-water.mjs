/* parts/earth-view/globe-water.mjs — vector coastlines, lakes and rivers of data/env prepared for the planet surface shader.
 *
 * Pure data (Node and browser, no three.js):
 *   shore  Uint8  W×H equirectangular signed distance to the nearest shoreline (128 = shore, land above, 1 step = SHORE_M/127 m).
 *          Interpolating a distance keeps the shoreline a smooth curve between cells at any zoom.
 *   index  Uint32 IW×IH, (first segment << 6 | count) of the river segments that can touch the cell
 *   segs   Float32 RGBA per segment: (lng0*100+18000) + class/16, lat0, lng1, lat1 in degrees
 * Channels follow the surveyed centre lines of rivers.bin.gz; an optional eraMask removes modern canals and reservoirs. */
import { buildCoastField, INDEX_W, INDEX_H } from './coast-field.mjs';
export { INDEX_W, INDEX_H };
const KM = 111195, RAD = Math.PI / 180;
export const SHORE_W = 8192, SHORE_H = 4096, SHORE_M = 12000, MAX_SEGS = 24;
/* metres around a channel that need its segments: line width, plus the green valley of the great rivers */
export const reachM = cls => cls >= 7 ? 9000 : 3500;
/* channel half width in metres, and the smooth bends added to the surveyed line: [waves over 131072 m on both axes, amplitude in m].
 * The surface shader and the carved local channels both use these, so a river continues unbroken from orbit into the playable area. */
export const RIVER_HALF = [12, 3.6], BEND_WRAP = 131072, RIVER_BENDS = [[9, 11, 900], [37, 31, 110]];
export const riverHalfM = cls => RIVER_HALF[0] + RIVER_HALF[1] * cls * cls;
function bendAt(lng, lat) {
  const a = lng * RAD, b = lat * RAD, d = [Math.cos(b) * Math.cos(a), Math.sin(b), -Math.cos(b) * Math.sin(a)];
  const q = d.map((v, i) => Math.abs(v + .02 * Math.sin(d[(i + 1) % 3] * 37) + .004 * Math.sin(d[(i + 2) % 3] * 411))), ax = q[0] > q[1] && q[0] > q[2] ? 0 : q[1] > q[2] ? 1 : 2;
  const p = (ax === 0 ? [d[1], d[2]] : ax === 1 ? [d[0], d[2]] : [d[0], d[1]]).map(v => v * 6371000), o = [0, 0];
  for (const [m, n, amp] of RIVER_BENDS) { const k = [m, n].map(v => v * 2 * Math.PI / BEND_WRAP); for (const i of [0, 1]) o[i] += amp * (Math.sin(p[1 - i] * k[i]) + .5 * Math.sin(p[1 - i] * k[i] * 2 + p[i] * k[1 - i] + 1.7)); }
  return o;
}
/* the visible course near (lng, lat) of the centre lines, in local metres (x east, z south): [{ cls, halfW, pts, minD }] */
export function localRivers(lines, lng, lat, mLng, mLat, reach) {
  const out = [], R = reach * 2.2;
  for (const { cls, pts } of lines) {
    let run = []; const flush = () => { if (run.length > 1) out.push({ cls, halfW: riverHalfM(cls), pts: run }); run = []; };
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const x0 = (pts[k] - lng) * mLng, z0 = (lat - pts[k + 1]) * mLat, x1 = (pts[k + 2] - lng) * mLng, z1 = (lat - pts[k + 3]) * mLat, L = Math.hypot(x1 - x0, z1 - z0) || 1;
      if (Math.max(x0, x1) < -R || Math.min(x0, x1) > R || Math.max(z0, z1) < -R || Math.min(z0, z1) > R) { flush(); continue; }
      const n = Math.ceil(L / 120);
      for (let i = run.length ? 1 : 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n, z = z0 + (z1 - z0) * i / n; let px = x, pz = z; for (let q = 0; q < 12; q++) { const w = bendAt(lng + px / mLng, lat - pz / mLat); px = x + w[0]; pz = z - w[1]; } run.push([px, pz]); }
    }
    flush();
  }
  for (const r of out) { r.minD = Math.min(...r.pts.map(p => Math.hypot(p[0], p[1]))); }
  /* a channel that would cut through the town centre swings around it, and rejoins the true course before the survey edge */
  const far = 3000;
  for (let pass = 0; pass < 6; pass++) {
    let need = 0, dx = 0, dz = 0;
    for (const r of out) for (let k = 0; k + 1 < r.pts.length; k++) {
      const [ax, az] = r.pts[k], ex = r.pts[k + 1][0] - ax, ez = r.pts[k + 1][1] - az, l = Math.hypot(ex, ez) || 1, u = Math.max(0, Math.min(1, -(ax * ex + az * ez) / (l * l)));
      const qx = ax + u * ex, qz = az + u * ez, d = Math.hypot(qx, qz), short = r.halfW + 330 - d;
      if (short > need) { need = short; if (d > 1) { dx = qx / d; dz = qz / d; } else { dx = -ez / l; dz = ex / l; } }
    }
    if (need < 1) break;
    /* one shared sideways shift keeps confluences joined; pushing points radially would drag the channel through the town */
    for (const r of out) for (const p of r.pts) { const s = Math.max(0, Math.min(1, (far - Math.hypot(p[0], p[1])) / (far - 900))), m = need * s * s * (3 - 2 * s); p[0] += dx * m; p[1] += dz * m; }
  }
  for (const r of out) r.minD = Math.min(...r.pts.map(p => Math.hypot(p[0], p[1])));
  return out.filter(r => r.minD < reach);
}
/* large reservoirs of the 20th century (and Hongze, dammed by the Yellow River in 1194) that the lake outlines still contain: [w, s, e, n] */
const MODERN_LAKES = [[110.7, 32.3, 112, 33.3], [118.3, 29.2, 119.5, 30], [100.1, 35.8, 101.1, 36.4], [118.1, 32.9, 119.1, 33.7], [47.5, 53.2, 50.2, 56], [36.8, 57.9, 39.2, 59.2], [41.8, 47.3, 43.8, 48.9], [44.5, 48.7, 47.5, 51.9], [32.8, 46.7, 35.4, 47.9], [101, 53.4, 104, 57], [91, 54, 93.2, 56], [-64, 6.2, -62, 7.9], [-54.8, -25.6, -54, -24], [-42.6, -10.6, -40.7, -9.2], [-50.3, -5.2, -49, -3.6], [-60.6, -2.1, -59.2, -.9], [30.3, -16.1, 32.8, -15.4], [37.9, 35.8, 38.8, 36.5], [38, 37.2, 39.4, 38], [42.9, 33.5, 43.7, 34.5], [-115, 35.9, -113.9, 36.6], [-111.6, 36.8, -110.3, 37.9], [-103.8, 47.3, -101.2, 48.3], [-101, 44.3, -100, 46.9], [-125, 55, -122, 57], [81, 47, 84.5, 49.8], [76.9, 43.5, 78.3, 44]];

export function decodeLines(bytes) {
  const out = []; if (!bytes || bytes.length < 8 || bytes[0] !== 69 || bytes[1] !== 86) return out;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = dv.getUint32(4, true);
  for (let i = 0, p = 8; i < n && p + 4 <= bytes.length; i++) {
    const cls = bytes[p + 1], m = dv.getUint16(p + 2, true), pts = new Float64Array(m * 2); p += 4;
    for (let k = 0; k < m * 2; k++, p += 2) pts[k] = dv.getInt16(p, true) / 100;
    out.push({ cls, pts });
  }
  return out;
}
const inside = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
const share = (pts, b) => { let n = 0; for (let k = 0; k < pts.length; k += 2) if (inside(b, pts[k], pts[k + 1])) n++; return n / (pts.length / 2); };

/* rivers.bin.gz with optional historical era mask removing modern canals */
export const filterRivers = (rivers, eraMask) => {
  if (!eraMask) return rivers;
  const canals = (eraMask.entries || []).filter(e => e.kind === 'remove_canal').map(e => e.bbox);
  return rivers.filter(l => !modernCanal(l) && !canals.some(b => share(l.pts, b) > .25));
};
export const ancientRivers = filterRivers;
/* Ismailia and Nubariya canals (19th and 20th century) */
const modernCanal = l => l.cls <= 5 && l.pts.every((v, k) => k & 1 ? v > 29.9 && v < 31.4 : v > 29.8 && v < 32.7);
/* lakes (filtered if eraMask is given), and which rows start on land at the date line: coast arcs are cut there without a closing edge */
export function coastSets(coast, lakes, eraMask = null) {
  const dams = (eraMask?.entries || []).filter(e => e.kind === 'remove_reservoir').map(e => e.bbox), cuts = [];
  for (const { pts } of coast) for (const e of [0, pts.length - 2]) if (pts[e] <= -179.995 && (pts[0] !== pts[pts.length - 2] || pts[1] !== pts[pts.length - 1])) cuts.push(pts[e + 1]);
  cuts.sort((a, b) => b - a); if (cuts.length & 1) cuts.push(-91);
  const filteredLakes = eraMask
    ? lakes.filter(l => !dams.some(b => share(l.pts, b) > .5) && !MODERN_LAKES.some(b => share(l.pts, b) > .7))
    : lakes;
  return { lakes: filteredLakes, west: lat => { for (let k = 0; k < cuts.length; k += 2) if (lat < cuts[k] && lat > cuts[k + 1]) return 1; return 0; } };
}
export function buildGlobeWater({ rivers, coast, lakes, eraMask = null }) {
  const { lakes: lakeLines, west } = coastSets(coast, lakes, eraMask), riverLines = filterRivers(rivers, eraMask);

  /* ---- shoreline: even-odd fill for the side, exact segment distance for a narrow band ---- */
  const W = SHORE_W, H = SHORE_H, flip = new Uint8Array(W * H), dist = new Uint8Array(W * H).fill(127), dLat = 180 / H, dLng = 360 / W, q = 127 / SHORE_M;
  for (const set of [coast, lakeLines]) for (const { pts } of set) for (let k = 0; k + 3 < pts.length; k += 2) {
    const x0 = pts[k], y0 = pts[k + 1], x1 = pts[k + 2], y1 = pts[k + 3]; if (x0 === x1 && y0 === y1 || Math.abs(x1 - x0) > 180) continue;
    const fy0 = (90 - y0) / dLat - .5, fy1 = (90 - y1) / dLat - .5, a = Math.min(fy0, fy1), b = Math.max(fy0, fy1);
    for (let r = Math.max(0, Math.ceil(a)); r < b && r < H; r++) { const t = (r - fy0) / (fy1 - fy0), c = Math.ceil((x0 + (x1 - x0) * t + 180) / dLng - .5); if (c < W) flip[r * W + Math.max(0, c)] ^= 1; }
    if (Math.abs(x0) > 179.99 && Math.abs(x1) > 179.99 || y0 < -89 || y1 < -89) continue; // map frame, not a shore
    const r0 = Math.max(0, Math.floor(a - SHORE_M / KM / dLat)), r1 = Math.min(H - 1, Math.ceil(b + SHORE_M / KM / dLat));
    for (let r = r0; r <= r1; r++) {
      const lat = 90 - (r + .5) * dLat, cx = Math.max(.02, Math.cos(lat * RAD)) * KM, pad = Math.min(60, SHORE_M / cx / dLng), py = (y0 - lat) * KM, vy = (y1 - y0) * KM, vx = (x1 - x0) * cx, vv = vx * vx + vy * vy;
      const c0 = Math.floor((Math.min(x0, x1) + 180) / dLng - .5 - pad), c1 = Math.ceil((Math.max(x0, x1) + 180) / dLng - .5 + pad);
      for (let c = c0; c <= c1; c++) {
        const px = (x0 - (-180 + (c + .5) * dLng)) * cx, t = Math.max(0, Math.min(1, -(px * vx + py * vy) / vv)), ex = px + vx * t, ey = py + vy * t, d2 = ex * ex + ey * ey;
        if (d2 < SHORE_M * SHORE_M) { const v = Math.sqrt(d2) * q + .5 | 0, i = r * W + (c < 0 ? c + W : c >= W ? c - W : c); if (v < dist[i]) dist[i] = v; }
      }
    }
  }
  for (let r = 0, i = 0; r < H; r++) { let land = west(90 - (r + .5) * dLat); for (let c = 0; c < W; c++, i++) { land ^= flip[i]; dist[i] = land ? 128 + dist[i] : 128 - dist[i]; } }

  /* an island that slips between the cell centres still gets one cell, so it does not vanish from far away */
  for (const { pts } of coast) {
    const m = pts.length; if (pts[0] !== pts[m - 2] || pts[1] !== pts[m - 1] || m > 400) continue;
    let x0 = 999, x1 = -999, y0 = 999, y1 = -999; for (let k = 0; k < m; k += 2) { x0 = Math.min(x0, pts[k]); x1 = Math.max(x1, pts[k]); y0 = Math.min(y0, pts[k + 1]); y1 = Math.max(y1, pts[k + 1]); }
    const y = (y0 + y1) / 2, r = Math.max(400, Math.min((x1 - x0) * Math.cos(y * RAD), y1 - y0) * KM / 2); if (r > 4000) continue;
    const i = Math.min(H - 1, Math.floor((90 - y) / dLat)) * W + Math.min(W - 1, Math.floor(((x0 + x1) / 2 + 180) / dLng)); if (dist[i] < 128) dist[i] = 128 + Math.min(127, Math.round(r * q));
  }

  /* ---- river segments, bucketed by cell, greatest first ---- */
  const segs = [], cells = new Map(), cell = 360 / INDEX_W;
  for (const { cls, pts } of riverLines) for (let k = 0; k + 3 < pts.length; k += 2) {
    const x0 = pts[k], y0 = pts[k + 1], x1 = pts[k + 2], y1 = pts[k + 3]; if (Math.abs(x1 - x0) > 180) continue;
    const m = reachM(cls), my = m / KM, n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / cell)), id = segs.length; segs.push([x0, y0, x1, y1, cls]);
    for (let s = 0; s < n; s++) { /* long segments register piecewise, not as one big box */
      const ax = x0 + (x1 - x0) * s / n, ay = y0 + (y1 - y0) * s / n, bx = x0 + (x1 - x0) * (s + 1) / n, by = y0 + (y1 - y0) * (s + 1) / n, mx = my / Math.max(.05, Math.cos(Math.max(Math.abs(ay), Math.abs(by)) * RAD));
      for (let r = Math.max(0, Math.floor((90 - Math.max(ay, by) - my) / cell)); r <= Math.min(INDEX_H - 1, Math.floor((90 - Math.min(ay, by) + my) / cell)); r++)
        for (let c = Math.floor((Math.min(ax, bx) - mx + 180) / cell); c <= Math.floor((Math.max(ax, bx) + mx + 180) / cell); c++) { const key = r * INDEX_W + ((c % INDEX_W) + INDEX_W) % INDEX_W; let l = cells.get(key); if (!l) cells.set(key, l = []); if (l[l.length - 1] !== id) l.push(id); }
    }
  }
  const index = new Uint32Array(INDEX_W * INDEX_H), flat = []; let maxCell = 0;
  for (const [key, l] of cells) { l.sort((a, b) => segs[b][4] - segs[a][4] || a - b); maxCell = Math.max(maxCell, l.length); const u = l.slice(0, MAX_SEGS); index[key] = (flat.length << 6 | u.length) >>> 0; flat.push(...u); }
  const SW = 512, SH = Math.max(1, Math.ceil(flat.length / SW)), data = new Float32Array(SW * SH * 4);
  flat.forEach((id, i) => { const s = segs[id]; data[i * 4] = Math.round(s[0] * 100 + 18000) + s[4] / 16; data[i * 4 + 1] = s[1]; data[i * 4 + 2] = s[2]; data[i * 4 + 3] = s[3]; });
  return { shore: dist, index, segs: data, segW: SW, segH: SH, stats: { rivers: riverLines.length, dropped: rivers.length - riverLines.length, lakes: lakeLines.length, segments: segs.length, listed: flat.length, maxCell } };
}

/* Worker entry: { base, only, eraMaskUrl } -> loads the data/env vectors itself and hands the finished arrays over without copying. */
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = async ({ data: { base, only, eraMaskUrl = null } }) => {
  try {
    const lines = async f => decodeLines(new Uint8Array(await new Response((await fetch(base + f + '.bin.gz')).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()));
    const maskP = eraMaskUrl ? fetch(eraMaskUrl).then(r => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null);
    const [rivers, coast, lakes, eraMask] = await Promise.all([only ? [] : lines('rivers'), lines('coast'), lines('lakes'), maskP]);
    if (only) { const s = coastSets(coast, lakes, eraMask), c = buildCoastField([coast, s.lakes], s.west); self.postMessage({ coast: c }, [c.index.buffer, c.segs.buffer]); return; }
    const w = buildGlobeWater({ rivers, coast, lakes, eraMask }); self.postMessage(w, [w.shore.buffer, w.index.buffer, w.segs.buffer]);
  } catch (e) { self.postMessage({ error: String(e) }); }
};
