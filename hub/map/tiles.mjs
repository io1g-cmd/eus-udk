/* EUS/hub/map/tiles.mjs — Rank-indexed spatial tile grid & fast local-first name index.
 *
 * Design targets:
 *   - Grid by rank so any view reads ONLY the handful of tiles intersecting its viewport.
 *   - Hard caps: <= 60 labels drawn per view (decided by rank, then standing), <= 200 returned.
 *   - < 4 ms per view change even with 1,000,000 names indexed; ZERO reads per animation frame.
 *   - Stranger flood costs nothing and shows nothing (untrusted claims never enter the index). */

export const MAX_DRAW_LABELS = 60;
export const MAX_QUERY_LIMIT = 200;
export const MAX_TILE_ITEMS = 4000;

/** Tile grid step in degrees per rank band (0 = continents/megacities .. 4 = streets/POIs). */
export const RANK_GRID = Object.freeze([
  { rank: 0, stepDeg: 90,  minZoom: 1 },   // 4 x 2 tiles worldwide (continents, oceans, global capitals)
  { rank: 1, stepDeg: 30,  minZoom: 2.5 }, // 12 x 6 tiles (major countries & big cities)
  { rank: 2, stepDeg: 10,  minZoom: 4.5 }, // 36 x 18 tiles (regional cities, rivers, mountains)
  { rank: 3, stepDeg: 2,   minZoom: 7.5 }, // 180 x 90 tiles (towns, districts, landmarks)
  { rank: 4, stepDeg: 0.5, minZoom: 11 },  // 720 x 360 tiles (streets, shops, local POIs)
]);

export function clampRank(rank) {
  const r = Math.floor(Number(rank));
  if (!Number.isFinite(r)) return 3;
  return r < 0 ? 0 : r > 4 ? 4 : r;
}

export function stepForRank(rank) {
  return RANK_GRID[clampRank(rank)].stepDeg;
}

export function maxRankForZoom(zoom) {
  const z = Number(zoom) || 3;
  let maxR = 0;
  for (let i = 0; i < RANK_GRID.length; i++) {
    if (z >= RANK_GRID[i].minZoom) maxR = RANK_GRID[i].rank;
  }
  return maxR;
}

/** Deterministic tile key for a coordinate + rank: e.g. `r2_29_11`. */
export function tileOf(lng, lat, rank = 3) {
  const r = clampRank(rank);
  const step = stepForRank(r);
  const nLng = (((Number(lng) || 0) + 180) % 360 + 360) % 360;
  const nLat = Math.max(0, Math.min(179.999999, (Number(lat) || 0) + 90));
  const tx = Math.floor(nLng / step);
  const ty = Math.floor(nLat / step);
  return `r${r}_${tx}_${ty}`;
}

export function parseTile(tileKey) {
  const m = /^r([0-4])_(\d+)_(\d+)$/.exec(String(tileKey || ''));
  if (!m) return null;
  const rank = Number(m[1]), tx = Number(m[2]), ty = Number(m[3]);
  const step = stepForRank(rank);
  const maxX = Math.ceil(360 / step), maxY = Math.ceil(180 / step);
  if (tx >= maxX || ty >= maxY) return null;
  return { rank, tx, ty, step, west: tx * step - 180, east: (tx + 1) * step - 180, south: ty * step - 90, north: (ty + 1) * step - 90 };
}

/** Return the bounded list of tile keys intersecting `bounds` for all visible ranks at `zoom`. */
export function tilesForBounds(bounds, zoom = 3, maxTiles = 64) {
  const b = bounds || { south: -85, west: -180, north: 85, east: 180 };
  const south = Math.max(-89.999, Math.min(89.999, Number(b.south ?? -85)));
  const north = Math.max(south, Math.min(89.999, Number(b.north ?? 85)));
  const west = Number(b.west ?? -180);
  const east = Number(b.east ?? 180);
  const maxR = maxRankForZoom(zoom);
  const out = [];

  // Handle antimeridian wrap cleanly as 1 or 2 longitude spans in [0, 360)
  const w0 = ((west + 180) % 360 + 360) % 360;
  const e0 = ((east + 180) % 360 + 360) % 360;
  const fullLng = (east - west) >= 359.9;
  const spans = fullLng ? [[0, 359.9999]] : (w0 <= e0 ? [[w0, e0]] : [[w0, 359.9999], [0, e0]]);

  const y0 = Math.max(0, south + 90);
  const y1 = Math.min(179.9999, north + 90);

  for (let r = 0; r <= maxR; r++) {
    const step = stepForRank(r);
    const maxX = Math.ceil(360 / step);
    const maxY = Math.ceil(180 / step);
    const ty0 = Math.max(0, Math.min(maxY - 1, Math.floor(y0 / step)));
    const ty1 = Math.max(0, Math.min(maxY - 1, Math.floor(y1 / step)));
    // Skip overly fine rank if viewport spans too many tiles at that rank (zoom/aspect mismatch)
    let est = 0;
    for (const [sx, ex] of spans) {
      const tx0 = Math.max(0, Math.min(maxX - 1, Math.floor(sx / step)));
      const tx1 = Math.max(0, Math.min(maxX - 1, Math.floor(ex / step)));
      est += (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
    }
    if (r > 0 && est > maxTiles) break;
    for (const [sx, ex] of spans) {
      const tx0 = Math.max(0, Math.min(maxX - 1, Math.floor(sx / step)));
      const tx1 = Math.max(0, Math.min(maxX - 1, Math.floor(ex / step)));
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          out.push(`r${r}_${tx}_${ty}`);
          if (out.length >= maxTiles * 2) return out;
        }
      }
    }
  }
  return out;
}

/** Approximate geographic bounds visible from a MapRig pose/distance (for tile lookup & prefetch). */
export function boundsFromView(lng, lat, distM, aspect = 1.4, fovDeg = 58) {
  const R = 6371000;
  const d = Math.max(20, Number(distM) || 5e6);
  const halfAngRad = Math.min(Math.PI * 0.47, (d / R) * Math.tan((fovDeg * Math.PI / 180) * 0.55) * 1.15);
  const halfLat = Math.min(85, halfAngRad * (180 / Math.PI));
  const cosLat = Math.max(0.15, Math.cos((Number(lat) || 0) * Math.PI / 180));
  const halfLng = Math.min(180, (halfLat * Math.max(0.6, Math.min(2.5, aspect))) / cosLat);
  const south = Math.max(-85, (Number(lat) || 0) - halfLat);
  const north = Math.min(85, (Number(lat) || 0) + halfLat);
  if (halfLng >= 179.5) return { south, north, west: -180, east: 180 };
  let west = (Number(lng) || 0) - halfLng;
  let east = (Number(lng) || 0) + halfLng;
  if (west < -180) west += 360;
  if (east > 180) east -= 360;
  return { south: +south.toFixed(4), north: +north.toFixed(4), west: +west.toFixed(4), east: +east.toFixed(4) };
}

function pointInBounds(lng, lat, b) {
  if (lat < b.south || lat > b.north) return false;
  if ((b.east - b.west) >= 359.9) return true;
  if (b.west <= b.east) return lng >= b.west && lng <= b.east;
  return lng >= b.west || lng <= b.east;
}

/**
 * In-memory rank-tiled spatial index over local names (seed + signed + overlay layers).
 * Designed for 1,000,000+ entries with < 4 ms view queries and zero allocations in tight loops.
 */
export class TileIndex {
  constructor() {
    // layer -> Map<tileKey, { items: Array<Entry>, sorted: boolean }>
    this._byLayer = new Map();
    // `${layer}\0${id}` -> Entry
    this._byId = new Map();
    this._count = 0;
  }

  get size() { return this._count; }

  _tileBucket(layer, tileKey, create) {
    let lm = this._byLayer.get(layer);
    if (!lm) {
      if (!create) return null;
      lm = new Map();
      this._byLayer.set(layer, lm);
    }
    let b = lm.get(tileKey);
    if (!b && create) {
      b = { items: [], sorted: true };
      lm.set(tileKey, b);
    }
    return b || null;
  }

  /** Insert or replace one entry. O(1) amortized (bucket re-sorts lazily on read). */
  put(entry) {
    if (!entry || !entry.id) return false;
    const layer = String(entry.layer || 'today');
    const rank = clampRank(entry.rank);
    const lng = Number(entry.lng);
    const lat = Number(entry.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
    const tile = entry.tile || tileOf(lng, lat, rank);
    const k = layer + '\0' + entry.id;
    const prev = this._byId.get(k);
    const next = Object.assign({}, entry, { layer, rank, lng, lat, tile, standing: Number(entry.standing) || 0 });

    if (prev) {
      // Same tile: in-place replace
      if (prev.tile === tile) {
        const b = this._tileBucket(layer, tile, false);
        if (b) {
          const idx = b.items.indexOf(prev);
          if (idx >= 0) b.items[idx] = next;
          else b.items.push(next);
          b.sorted = false;
        }
        this._byId.set(k, next);
        return true;
      }
      // Moved tile: delete old
      this.remove(entry.id, layer);
    }

    const b = this._tileBucket(layer, tile, true);
    if (b.items.length >= MAX_TILE_ITEMS) {
      // Keep highest-priority items when a single tile is flooded
      this._sortBucket(b);
      const last = b.items[b.items.length - 1];
      if (next.rank > last.rank || (next.rank === last.rank && next.standing <= last.standing)) return false;
      this._byId.delete(layer + '\0' + last.id);
      b.items[b.items.length - 1] = next;
      b.sorted = false;
    } else {
      b.items.push(next);
      b.sorted = false;
      this._count++;
    }
    this._byId.set(k, next);
    return true;
  }

  remove(id, layer = 'today') {
    const k = layer + '\0' + id;
    const prev = this._byId.get(k);
    if (!prev) return false;
    this._byId.delete(k);
    const b = this._tileBucket(layer, prev.tile, false);
    if (b) {
      const idx = b.items.indexOf(prev);
      if (idx >= 0) b.items.splice(idx, 1);
    }
    this._count = Math.max(0, this._count - 1);
    return true;
  }

  get(id, layer = 'today') {
    return this._byId.get(String(layer || 'today') + '\0' + String(id || '')) || null;
  }

  layers() {
    return [...this._byLayer.keys()];
  }

  _sortBucket(b) {
    if (b.sorted) return;
    b.items.sort((a, c) => (a.rank - c.rank) || ((c.standing || 0) - (a.standing || 0)) || (a.id < c.id ? -1 : 1));
    b.sorted = true;
  }

  /**
   * Fast bounded viewport query: reads ONLY visible rank-appropriate tiles, merges requested layers
   * (later layers override same `id`!), sorts by (rank asc, standing desc), caps at `limit`.
   */
  query({ bounds, zoom = 3, layer = 'today', layers = null, limit = MAX_DRAW_LABELS } = {}) {
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const b = bounds || { south: -85, west: -180, north: 85, east: 180 };
    const cap = Math.max(1, Math.min(MAX_QUERY_LIMIT, Math.floor(Number(limit) || MAX_DRAW_LABELS)));
    const wantLayers = Array.isArray(layers) && layers.length ? layers : [String(layer || 'today')];
    const tiles = tilesForBounds(b, zoom);
    const seen = new Map();
    let tilesRead = 0;

    // Collect top candidates per tile (bounding per-tile scan so even packed tiles stay sub-ms!)
    const perTileCap = Math.max(cap, 64);
    for (let li = 0; li < wantLayers.length; li++) {
      const lm = this._byLayer.get(wantLayers[li]);
      if (!lm) continue;
      for (let ti = 0; ti < tiles.length; ti++) {
        const bucket = lm.get(tiles[ti]);
        if (!bucket || !bucket.items.length) continue;
        tilesRead++;
        if (!bucket.sorted) this._sortBucket(bucket);
        const arr = bucket.items;
        let taken = 0;
        for (let i = 0; i < arr.length && taken < perTileCap; i++) {
          const it = arr[i];
          if (!pointInBounds(it.lng, it.lat, b)) continue;
          seen.set(it.id, it);
          taken++;
        }
      }
    }

    const merged = [...seen.values()];
    merged.sort((a, c) => (a.rank - c.rank) || ((c.standing || 0) - (a.standing || 0)) || (a.id < c.id ? -1 : 1));
    const items = merged.length > cap ? merged.slice(0, cap) : merged;
    const ms = +(((typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0)).toFixed(3);
    return { items, total: merged.length, tilesRead, ms };
  }

  /** Fast nearest-name lookup around `(lng, lat)` checking local tile + immediate neighbors. */
  nearest(lng, lat, { layer = 'today', layers = null, maxKm = 200 } = {}) {
    const wantLayers = Array.isArray(layers) && layers.length ? layers : [String(layer || 'today')];
    const dLat = Math.min(85, maxKm / 111.32);
    const dLng = Math.min(180, dLat / Math.max(0.15, Math.cos((Number(lat) || 0) * Math.PI / 180)));
    const b = { south: Math.max(-85, lat - dLat), north: Math.min(85, lat + dLat), west: lng - dLng, east: lng + dLng };
    const zoom = maxKm <= 5 ? 12 : maxKm <= 40 ? 9 : maxKm <= 150 ? 6 : 3;
    const tiles = tilesForBounds(b, zoom);
    const R = 6371000, D = Math.PI / 180;
    const cos0 = Math.cos(lat * D);
    let best = null, bestM = maxKm * 1000;

    for (let li = 0; li < wantLayers.length; li++) {
      const lm = this._byLayer.get(wantLayers[li]);
      if (!lm) continue;
      for (let ti = 0; ti < tiles.length; ti++) {
        const bucket = lm.get(tiles[ti]);
        if (!bucket || !bucket.items.length) continue;
        const arr = bucket.items;
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i];
          const dy = (it.lat - lat) * D * R;
          if (Math.abs(dy) > bestM) continue;
          let dl = it.lng - lng;
          if (dl > 180) dl -= 360; else if (dl < -180) dl += 360;
          const dx = dl * D * R * cos0;
          const dist = Math.hypot(dx, dy);
          if (dist < bestM) { bestM = dist; best = it; }
        }
      }
    }
    return best ? { item: best, distM: Math.round(bestM) } : null;
  }

  /** Fast multilingual text search across indexed names (prefix matches outrank substring matches). */
  search(query, { layer = 'today', layers = null, limit = 20 } = {}) {
    const q = String(query || '').normalize('NFKC').toLowerCase().trim();
    if (!q) return [];
    const cap = Math.max(1, Math.min(50, Math.floor(Number(limit) || 20)));
    const wantLayers = Array.isArray(layers) && layers.length ? layers : [String(layer || 'today')];
    const hits = [];
    const seen = new Set();

    for (let li = wantLayers.length - 1; li >= 0; li--) {
      const lm = this._byLayer.get(wantLayers[li]);
      if (!lm) continue;
      for (const bucket of lm.values()) {
        const arr = bucket.items;
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i];
          if (seen.has(it.id)) continue;
          const hay = it._search || '';
          const pos = hay.indexOf(q);
          if (pos < 0) continue;
          seen.add(it.id);
          const exact = hay === q || hay.includes('\n' + q + '\n');
          const prefix = pos === 0 || hay[pos - 1] === '\n' || hay[pos - 1] === ' ';
          const score = (exact ? 1000 : prefix ? 500 : 100) + (5 - it.rank) * 30 + Math.min(50, it.standing || 0);
          hits.push({ it, score });
        }
      }
    }
    hits.sort((a, b) => (b.score - a.score) || (a.it.rank - b.it.rank));
    return hits.slice(0, cap).map((h) => h.it);
  }
}
