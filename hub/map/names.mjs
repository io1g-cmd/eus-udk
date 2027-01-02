/* EUS/hub/map/names.mjs — Community-signed place names on ordinary EUS paths & consensus.
 *
 * One place = one EUS path: /hub/map/names/<tile>/<id> (or <overlayRoot>/<tile>/<id>).
 * Record shape:
 *   { v: 1, kind, at: { lng, lat } | { line: [[lng,lat]...] } | { area: [[lng,lat]...] },
 *     name: { en, "zh-tw", ... }, rank: 0..4, layer: "today" | string, from?, to?, ref? }
 *
 * Consensus: ordinary EUS trust.best + db.inspect + about.standing (if settled).
 *   - No new voting, no server, no admin.
 *   - Stranger floods are rejected before reading any blob (zero cost, zero UI).
 *   - Unagreed competing names: strongest for me wins, competing names 1 press away.
 *   - suggest() ALWAYS asks the system's own signing confirmation; never silent. */

import { TileIndex, tileOf, clampRank, tilesForBounds, boundsFromView, MAX_DRAW_LABELS, MAX_QUERY_LIMIT } from './tiles.mjs';
import { pickName, currentLang } from './i18n.mjs';

export const NAMES_ROOT = ['hub', 'map', 'names'];
export const DEFAULT_LAYER = 'today';
export const VALID_KINDS = new Set([
  'city', 'town', 'village', 'district', 'country', 'continent', 'ocean', 'sea',
  'river', 'lake', 'mountain', 'island', 'park', 'nature', 'landmark', 'building',
  'station', 'port', 'airport', 'road', 'bridge', 'square', 'market', 'school',
  'hospital', 'temple', 'place', 'water', 'region',
]);

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const LAYER_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/i;
const LANG_RE = /^[a-z]{2}(-[a-z0-9]{2,8})?$/i;

function normLng(v) {
  let n = Number(v);
  if (!Number.isFinite(n)) return 0;
  n = ((n + 180) % 360 + 360) % 360 - 180;
  return n === -180 ? 180 : +n.toFixed(6);
}
function normLat(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return +Math.max(-85, Math.min(85, n)).toFixed(6);
}
function cleanStr(s, max = 120) {
  return String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max);
}
function slugify(s) {
  const raw = String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return raw || '';
}
function fnv32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Normalize & validate a place record. Throws on malformed input. */
export function normalizeNameRecord(raw, opts = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('name record must be an object');
  const kind = String(raw.kind || 'place').trim().toLowerCase();
  if (!VALID_KINDS.has(kind)) throw new Error('invalid place kind: ' + kind);

  const layer = String(raw.layer || opts.layer || DEFAULT_LAYER).trim().toLowerCase();
  if (!LAYER_RE.test(layer)) throw new Error('invalid layer: ' + layer);

  // Geometry: point { lng, lat }, line { line: [[lng,lat]...] }, or area { area: [[lng,lat]...] }
  const atIn = raw.at;
  if (!atIn || typeof atIn !== 'object') throw new Error('missing at geometry');
  let at, lng, lat;
  if (Array.isArray(atIn.line) && atIn.line.length >= 2) {
    const pts = atIn.line.slice(0, 128).map((p) => Array.isArray(p) ? [normLng(p[0]), normLat(p[1])] : [normLng(p.lng), normLat(p.lat)]);
    at = { line: pts };
    const mid = pts[Math.floor(pts.length / 2)];
    lng = mid[0]; lat = mid[1];
  } else if (Array.isArray(atIn.area) && atIn.area.length >= 3) {
    const pts = atIn.area.slice(0, 128).map((p) => Array.isArray(p) ? [normLng(p[0]), normLat(p[1])] : [normLng(p.lng), normLat(p.lat)]);
    at = { area: pts };
    let sx = 0, sy = 0;
    for (const p of pts) { sx += p[0]; sy += p[1]; }
    lng = normLng(sx / pts.length); lat = normLat(sy / pts.length);
  } else if (Number.isFinite(Number(atIn.lng)) && Number.isFinite(Number(atIn.lat))) {
    lng = normLng(atIn.lng); lat = normLat(atIn.lat);
    at = { lng, lat };
  } else {
    throw new Error('at requires {lng,lat}, {line}, or {area}');
  }

  // Multilingual name map
  const nameOut = {};
  const rawName = raw.name;
  if (typeof rawName === 'string') {
    const cleaned = cleanStr(rawName, 120);
    if (cleaned) nameOut[String(opts.lang || 'en').toLowerCase()] = cleaned;
  } else if (rawName && typeof rawName === 'object' && !Array.isArray(rawName)) {
    let n = 0;
    for (const [k, v] of Object.entries(rawName)) {
      if (n >= 24) break;
      const lk = String(k || '').trim().toLowerCase();
      if (!LANG_RE.test(lk) || typeof v !== 'string') continue;
      const cv = cleanStr(v, 120);
      if (cv) { nameOut[lk] = cv; n++; }
    }
  }
  if (!Object.keys(nameOut).length) throw new Error('at least one place name is required');

  const rank = clampRank(raw.rank != null ? raw.rank : (kind === 'continent' || kind === 'ocean' ? 0 : kind === 'country' || kind === 'city' ? 1 : kind === 'town' || kind === 'river' || kind === 'lake' || kind === 'mountain' ? 2 : 3));
  const out = { v: 1, kind, at, name: nameOut, rank, layer };
  if (raw.from != null && Number.isFinite(Number(raw.from))) out.from = Math.floor(Number(raw.from));
  if (raw.to != null && Number.isFinite(Number(raw.to))) out.to = Math.floor(Number(raw.to));
  if (raw.ref != null && String(raw.ref).trim()) out.ref = cleanStr(raw.ref, 160);

  return { record: out, lng, lat, tile: tileOf(lng, lat, rank) };
}

function buildSearchText(nameMap) {
  const parts = [];
  for (const v of Object.values(nameMap || {})) {
    if (typeof v === 'string' && v.trim()) parts.push(v.normalize('NFKC').toLowerCase().trim());
  }
  return '\n' + parts.join('\n') + '\n';
}

export function makePlaceId(record, lng, lat) {
  const first = record.name.en || Object.values(record.name)[0] || record.kind;
  const base = slugify(first);
  const hash = fnv32(`${record.layer}:${record.kind}:${lng.toFixed(3)},${lat.toFixed(3)}:${first}`);
  return base ? `${base.slice(0, 32)}-${hash}` : `p-${hash}`;
}

/** Convert Natural Earth `cities.json` (Public Domain) into baseline seed entries for `'today'`. */
export function buildSeedEntries(rawPlaces) {
  const list = Array.isArray(rawPlaces) ? rawPlaces : [];
  const entries = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || !c.name || !Number.isFinite(Number(c.lat)) || !Number.isFinite(Number(c.lng))) continue;
    const lng = normLng(c.lng), lat = normLat(c.lat);
    const pop = Number(c.pop) || 0;
    const cap = Number(c.capital) === 1;
    const wc = Number(c.worldcity) === 1;
    const sr = Number(c.scalerank);
    let rank;
    if (c.rank != null && Number.isFinite(Number(c.rank)) && (c.kind === 'continent' || c.kind === 'ocean' || c.kind === 'sea' || c.kind === 'country' || c.id)) {
      rank = clampRank(c.rank);
    } else {
      rank = 3;
      if (wc || (cap && pop >= 2000000) || pop >= 6000000 || (Number.isFinite(sr) && sr <= 1)) rank = 0;
      else if (cap || pop >= 1000000 || (Number.isFinite(sr) && sr <= 3)) rank = 1;
      else if (pop >= 200000 || (Number.isFinite(sr) && sr <= 6)) rank = 2;
    }
    const kind = c.kind && VALID_KINDS.has(c.kind) ? c.kind : (pop >= 100000 || cap ? 'city' : 'town');
    const nameMap = typeof c.name === 'object' ? Object.assign({}, c.name) : { en: cleanStr(c.name, 100) };
    const id = c.id ? String(c.id) : ('ne-' + (slugify(nameMap.en) || 'c') + '-' + fnv32(`${nameMap.en}:${lng.toFixed(2)},${lat.toFixed(2)}`).slice(0, 6));
    const tile = tileOf(lng, lat, rank);
    entries.push({
      id,
      path: [...NAMES_ROOT, tile, id],
      tile,
      layer: DEFAULT_LAYER,
      kind,
      rank,
      lng,
      lat,
      at: { lng, lat },
      name: nameMap,
      standing: Number(c.standing) || 0,
      source: 'seed',
      pop,
      adm0: c.adm0 || '',
      _search: buildSearchText(nameMap),
    });
  }
  return entries;
}

/**
 * Community Names Store backed by EUS Ledger + Trust + PathDB + TileIndex.
 * Supports:
 *   - Built-in Natural Earth seed for `'today'` (overridden by any signed name)
 *   - Ordinary EUS signed names under `/hub/map/names/<tile>/<id>`
 *   - Independent overlay layers owned by other apps/games under `<root>/<tile>/<id>`
 *   - Zero-cost stranger flood filtering & incremental ledger watch
 */
export class NamesStore {
  constructor(kernel, opts = {}) {
    this.k = kernel || null;
    this.root = Array.isArray(opts.root) && opts.root.length ? opts.root.slice() : NAMES_ROOT.slice();
    this.index = new TileIndex();
    this._overlays = new Map(); // layerId -> { id, root: segs[] }
    this._seedById = new Map(); // `${layer}\0${id}` -> seedEntry
    this._votersCache = { at: 0, set: null };
    this._prefetched = new Set();
    this._unwatch = [];
    this._seeded = false;
    this._hydrated = false;
    this._onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
  }

  /** Load baseline seed places once into the TileIndex (any signed name overrides per language). */
  loadSeed(rawCities) {
    if (this._seeded) return this._seedById.size;
    this._seeded = true;
    this._loadedLangs = new Set(['en']);
    const list = buildSeedEntries(rawCities);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      this._seedById.set(e.layer + '\0' + e.id, e);
      // Only insert if no signed entry already overrides this id
      const cur = this.index.get(e.id, e.layer);
      if (!cur || cur.source === 'seed') this.index.put(e);
    }
    return list.length;
  }

  /**
   * Merge one lazily-loaded language dictionary `{ [id]: localizedName }` into seed entries and
   * into any signed overrides that did NOT explicitly sign that language (per-language merge!).
   */
  applySeedLanguage(langCode, langMap) {
    const code = String(langCode || '').trim().toLowerCase();
    if (!code || code === 'en' || !langMap || typeof langMap !== 'object') return 0;
    if (!this._loadedLangs) this._loadedLangs = new Set(['en']);
    if (this._loadedLangs.has(code)) return 0;
    this._loadedLangs.add(code);
    let applied = 0;
    for (const [id, rawVal] of Object.entries(langMap)) {
      const val = cleanStr(rawVal, 100);
      if (!val) continue;
      const key = DEFAULT_LAYER + '\0' + id;
      const seed = this._seedById.get(key);
      if (seed) {
        seed.name = Object.assign({}, seed.name, { [code]: val });
        seed._search = buildSearchText(seed.name);
      }
      const cur = this.index.get(id, DEFAULT_LAYER);
      if (cur) {
        // Community-signed entries win per language: only fill `code` if the signed entry did NOT sign `code`!
        const signedLangs = cur._signedLangs || null;
        if (!signedLangs || !signedLangs.has(code)) {
          const nextName = Object.assign({}, cur.name, { [code]: val });
          this.index.put(Object.assign({}, cur, { name: nextName, _search: buildSearchText(nextName) }));
          applied++;
        }
      }
    }
    return applied;
  }

  /** Register an overlay layer owned by another app under its own path (e.g. ['/hub', 'mygame', 'names']). */
  async addLayer(layerId, rootSegs) {
    const id = String(layerId || '').trim().toLowerCase();
    if (!LAYER_RE.test(id)) throw new Error('invalid layer id: ' + id);
    const root = Array.isArray(rootSegs) ? rootSegs.map(String).filter(Boolean) : String(rootSegs || '').split('/').filter(Boolean);
    if (root.length < 2) throw new Error('overlay layer root must be an EUS path');
    this._overlays.set(id, { id, root });
    await this.syncRoot(root, id);
    return { id, root };
  }

  listLayers() {
    const set = new Set([DEFAULT_LAYER, ...this.index.layers(), ...this._overlays.keys()]);
    return [...set];
  }

  async _getVoters(root) {
    const k = this.k;
    if (!k || !k.trust) return null;
    const now = Date.now();
    if (this._votersCache.set && (now - this._votersCache.at) < 2000) return this._votersCache.set;
    try {
      const res = await k.trust.votersFor(root || this.root);
      const set = new Set();
      if (k.id && k.id.pubHex) set.add(String(k.id.pubHex).toLowerCase());
      if (res && res.voters) for (const p of res.voters) set.add(String(p).toLowerCase());
      this._votersCache = { at: now, set };
      return set;
    } catch {
      return null;
    }
  }

  invalidateVoters() {
    this._votersCache = { at: 0, set: null };
  }

  async _readBlobJSON(segs, hash, pub) {
    const k = this.k;
    if (!k) return null;
    if (k.blobs && typeof k.blobs.getJSON === 'function') {
      const d = await k.blobs.getJSON(hash).catch(() => null);
      if (d) return d;
    }
    if (k.blobs && typeof k.blobs.get === 'function') {
      const b = await k.blobs.get(hash).catch(() => null);
      if (b) { try { return JSON.parse(new TextDecoder().decode(b instanceof Uint8Array ? b : new Uint8Array(b))); } catch {} }
    }
    if (k.db && typeof k.db.resolveJSON === 'function') {
      const readOnce = async () => {
        if (pub) {
          const d = await k.db.resolveJSON(segs, { pub }).catch(() => null);
          if (d) return d;
        }
        return k.db.resolveJSON(segs, { requireOwnIfSolo: false }).catch(() => null);
      };
      let doc = await readOnce();
      if (!doc && typeof k.call === 'function') {
        await k.call('net.need', [segs]).catch(() => null);
        doc = await readOnce();
      }
      return doc;
    }
    return null;
  }

  /**
   * Resolve ONE place path via ordinary EUS consensus (trust.best + db.inspect + about.standing).
   * Works identically on host/Node AND inside sandboxed guest iframes!
   * Returns null if only untrusted strangers signed it (stranger flood costs nothing & shows nothing!).
   */
  async resolvePath(segs, defaultLayer = DEFAULT_LAYER) {
    const k = this.k;
    if (!k) return null;
    const rootPrefix = segs.slice(0, -2);
    let active = [];

    if (k.ledger && typeof k.ledger.at === 'function' && k.trust && typeof k.trust.votersFor === 'function') {
      const voters = await this._getVoters(rootPrefix);
      const rawClaims = await k.ledger.at(segs).catch(() => []);
      if (!rawClaims || !rawClaims.length) return null;
      // Filter to trusted voters BEFORE reading a single blob (stranger flood = O(1), zero blob I/O!)
      const latest = new Map();
      for (let i = 0; i < rawClaims.length; i++) {
        const c = rawClaims[i];
        if (!c || !c.pub) continue;
        const pub = String(c.pub).toLowerCase();
        if (voters && !voters.has(pub)) continue;
        const prev = latest.get(pub);
        if (!prev || (c.ts || 0) > (prev.ts || 0)) latest.set(pub, c);
      }
      active = [...latest.values()].filter((c) => c && c.hash);
    } else if (k.db && typeof k.db.inspect === 'function') {
      // Sandboxed guest path: db.inspect runs votersFor on the host and splits community vs stranger!
      const ins = await k.db.inspect(segs).catch(() => null);
      if (!ins) return null;
      const comm = Array.isArray(ins.community) ? ins.community.filter((c) => c && c.hash) : [];
      active = comm;
    }
    if (!active.length) return null;

    // Tally trusted votes by content hash (ordinary trust.best rules; me tie-break)
    const me = k.id && k.id.pubHex ? String(k.id.pubHex).toLowerCase() : '';
    const byHash = new Map();
    for (const c of active) {
      let row = byHash.get(c.hash);
      if (!row) { row = { hash: c.hash, votes: 0, pubs: [], ts: 0, mine: false }; byHash.set(c.hash, row); }
      row.votes++;
      const pub = String(c.pub).toLowerCase();
      row.pubs.push(pub);
      row.ts = Math.max(row.ts, Number(c.ts) || 0);
      if (pub === me) row.mine = true;
    }

    // Check if an about/round settle rule has settled a specific version on this path
    let settledHash = '';
    let standing = null;
    if (k && typeof k.call === 'function' && (!k._svc || k._svc.has('about'))) {
      try {
        const st = await k.call('about.standing', { path: segs }).catch(() => null);
        if (st && st.settle && Array.isArray(st.versions)) {
          standing = st;
          const settled = st.versions.filter((x) => x.settled).sort((a, b) => (b.trustHeads || b.heads || 0) - (a.trustHeads || a.heads || 0));
          if (settled.length && byHash.has(settled[0].hash)) settledHash = settled[0].hash;
        }
      } catch {}
    }

    const ranked = [...byHash.values()].sort((a, b) => {
      if (settledHash) {
        if (a.hash === settledHash) return -1;
        if (b.hash === settledHash) return 1;
      }
      return (b.votes - a.votes) || ((b.mine ? 1 : 0) - (a.mine ? 1 : 0)) || (b.ts - a.ts);
    });

    const readRec = async (row) => {
      const doc = await this._readBlobJSON(segs, row.hash, row.pubs[0]);
      if (!doc || typeof doc !== 'object') return null;
      try { return normalizeNameRecord(doc, { layer: defaultLayer }); } catch { return null; }
    };

    const winRow = ranked[0];
    const winNorm = await readRec(winRow);
    if (!winNorm) return null;

    const alternatives = [];
    for (let i = 1; i < ranked.length && alternatives.length < 8; i++) {
      const altNorm = await readRec(ranked[i]);
      if (altNorm) {
        alternatives.push({
          hash: ranked[i].hash,
          votes: ranked[i].votes,
          pubs: ranked[i].pubs,
          record: altNorm.record,
        });
      }
    }

    const id = segs[segs.length - 1];
    const tile = segs[segs.length - 2];
    const layer = winNorm.record.layer || defaultLayer;
    // Per-language override: merge signed languages over any matching seed entry so signing zh-tw never wipes en!
    const seedMatch = this._seedById.get(layer + '\0' + id);
    const mergedName = seedMatch ? Object.assign({}, seedMatch.name, winNorm.record.name) : winNorm.record.name;
    const signedLangs = new Set(Object.keys(winNorm.record.name || {}));
    const entry = {
      id,
      path: segs.slice(),
      tile: winNorm.tile || tile,
      layer,
      kind: winNorm.record.kind,
      rank: winNorm.record.rank,
      lng: winNorm.lng,
      lat: winNorm.lat,
      at: winNorm.record.at,
      name: mergedName,
      _signedLangs: signedLangs,
      from: winNorm.record.from,
      to: winNorm.record.to,
      ref: winNorm.record.ref,
      standing: winRow.votes + (settledHash === winRow.hash ? 10 : 0) + (winRow.mine ? 0.5 : 0),
      votes: winRow.votes,
      signers: winRow.pubs,
      hash: winRow.hash,
      alternatives,
      settleInfo: standing,
      source: 'signed',
      _search: buildSearchText(mergedName),
    };
    return entry;
  }

  /** Hydrate all trusted local ledger entries under a root into the TileIndex (local ledger first!). */
  async syncRoot(root = this.root, defaultLayer = DEFAULT_LAYER) {
    const k = this.k;
    if (!k) return 0;
    const prefix = root.join('\n');
    const paths = new Set();

    if (k.ledger && typeof k.ledger.each === 'function') {
      const voters = await this._getVoters(root);
      await k.ledger.each(prefix, (c) => {
        if (!c || !c.path || !c.pub) return;
        if (!c.path.startsWith(prefix + '\n')) return;
        // Ignore stranger claims at scan time -> zero cost even under a massive stranger flood!
        if (voters && !voters.has(String(c.pub).toLowerCase())) return;
        const segs = c.path.split('\n');
        if (segs.length !== root.length + 2) return;
        if (segs[segs.length - 1].startsWith('.') || segs[segs.length - 2].startsWith('.')) return;
        paths.add(c.path);
      });
    } else if (k.db && typeof k.db.list === 'function') {
      // Sandboxed guest path: enumerate tile directories then place IDs via db.list
      const tiles = await k.db.list(root).catch(() => []);
      for (const td of tiles || []) {
        const tn = typeof td === 'string' ? td : (td && td.name);
        if (!tn || tn.startsWith('.')) continue;
        const kids = await k.db.list([...root, tn]).catch(() => []);
        for (const kd of kids || []) {
          const kn = typeof kd === 'string' ? kd : (kd && kd.name);
          if (!kn || kn.startsWith('.')) continue;
          paths.add([...root, tn, kn].join('\n'));
        }
      }
    }
    let loaded = 0;
    for (const pk of paths) {
      const segs = pk.split('\n');
      const entry = await this.resolvePath(segs, defaultLayer);
      if (entry) {
        this.index.put(entry);
        loaded++;
      } else {
        // Withdrawn / revoked: fall back to seed if one existed, otherwise remove
        const id = segs[segs.length - 1];
        const seed = this._seedById.get(defaultLayer + '\0' + id);
        if (seed) this.index.put(seed);
        else this.index.remove(id, defaultLayer);
      }
    }
    this._hydrated = true;
    return loaded;
  }

  /** Watch live ledger changes under `/hub/map/names` so peer updates appear automatically! */
  watch() {
    const k = this.k;
    if (!k || !k.db || typeof k.db.watch !== 'function') return () => {};
    const prefix = this.root.join('\n');
    const handle = (segs, retry) => {
      this.resolvePath(segs, DEFAULT_LAYER).then((entry) => {
        if (entry) {
          this.index.put(entry);
          if (this._onChange) this._onChange(segs, entry);
        } else if (retry > 0) {
          setTimeout(() => handle(segs, retry - 1), 600);
        } else {
          const id = segs[segs.length - 1];
          const seed = this._seedById.get(DEFAULT_LAYER + '\0' + id);
          if (seed) this.index.put(seed);
          else this.index.remove(id, DEFAULT_LAYER);
          if (this._onChange) this._onChange(segs, null);
        }
      }).catch(() => {});
    };
    const off = k.db.watch(this.root, (pathStr) => {
      const p = String(pathStr || '');
      if (!p.startsWith(prefix + '\n') && !p.startsWith(this.root.join('/') + '/')) return;
      const segs = p.split(/[\n/]/).filter(Boolean);
      if (segs.length !== this.root.length + 2) return;
      if (segs[segs.length - 1].startsWith('.')) return;
      handle(segs, 3);
    });
    this._unwatch.push(off);
    return off;
  }

  close() {
    for (const fn of this._unwatch) { try { fn(); } catch {} }
    this._unwatch = [];
  }

  /** Prefetch destination tiles when rig.fly is moving to a new area (non-blocking, bounded). */
  prefetchFor(lng, lat, distM, aspect = 1.4) {
    const k = this.k;
    if (!k || typeof k.call !== 'function') return [];
    const b = boundsFromView(lng, lat, distM, aspect);
    const zoom = Math.max(1, Math.min(18, 1 + Math.log2(18000000 / Math.max(40, Number(distM) || 5e6))));
    const tiles = tilesForBounds(b, zoom, 16);
    const asked = [];
    for (let i = 0; i < tiles.length && asked.length < 8; i++) {
      const tk = tiles[i];
      if (this._prefetched.has(tk)) continue;
      this._prefetched.add(tk);
      if (this._prefetched.size > 512) this._prefetched.clear();
      asked.push(tk);
      k.call('net.need', [[...this.root, tk], { subtree: true }]).catch(() => null);
    }
    return asked;
  }

  /** Contract method `names({ bounds, zoom, layer, layers, lang, limit })`. Local-first, <4ms. */
  queryNames({ bounds, zoom = 3, layer = DEFAULT_LAYER, layers = null, lang = '', limit = MAX_DRAW_LABELS } = {}) {
    const wantLang = lang || currentLang(typeof window !== 'undefined' ? window.LT : null);
    const res = this.index.query({ bounds, zoom, layer, layers, limit: Math.min(MAX_QUERY_LIMIT, Number(limit) || MAX_DRAW_LABELS) });
    return {
      items: res.items.map((it) => ({
        id: it.id,
        path: it.path,
        tile: it.tile,
        kind: it.kind,
        at: it.at,
        lng: it.lng,
        lat: it.lat,
        name: it.name,
        label: pickName(it.name, wantLang),
        rank: it.rank,
        layer: it.layer,
        from: it.from,
        to: it.to,
        ref: it.ref,
        standing: it.standing || 0,
        votes: it.votes || 0,
        alternatives: it.alternatives ? it.alternatives.length : 0,
        source: it.source || 'signed',
      })),
      total: res.total,
      tilesRead: res.tilesRead,
      ms: res.ms,
    };
  }

  /** Contract method `name({ id, path?, tile?, layer? })` — full detail including signers & alternatives. */
  async getName(p = {}) {
    const o = typeof p === 'string' ? { id: p } : (p || {});
    const layer = String(o.layer || DEFAULT_LAYER);
    let segs = null;
    if (Array.isArray(o.path) && o.path.length) segs = o.path.map(String);
    else if (o.id) {
      const hit = this.index.get(o.id, layer);
      if (hit && hit.path) segs = hit.path;
      else if (o.tile) segs = [...this.root, String(o.tile), String(o.id)];
    }
    let resolved = segs ? await this.resolvePath(segs, layer).catch(() => null) : null;
    const hit = o.id ? this.index.get(o.id, layer) : null;
    if (!resolved && !hit) return null;
    const main = resolved || hit;
    return {
      id: main.id,
      path: main.path,
      tile: main.tile,
      layer: main.layer,
      record: {
        v: 1, kind: main.kind, at: main.at, name: main.name, rank: main.rank,
        layer: main.layer, ...(main.from != null ? { from: main.from } : {}),
        ...(main.to != null ? { to: main.to } : {}), ...(main.ref ? { ref: main.ref } : {}),
      },
      winner: main.hash ? { hash: main.hash, votes: main.votes || 1, pubs: main.signers || [] } : null,
      alternatives: main.alternatives || [],
      signers: main.signers || [],
      standing: main.settleInfo || null,
      source: main.source || 'signed',
    };
  }

  /**
   * Contract method `suggest({ id?, kind, at, name, rank?, layer?, from?, to?, ref?, root? })`.
   * ALWAYS asks the system's own signing confirmation; NEVER silent.
   */
  async suggest(raw, opts = {}) {
    const k = this.k;
    if (!k || !k.db) throw new Error('kernel db unavailable');
    const lang = opts.lang || currentLang(typeof window !== 'undefined' ? window.LT : null);
    const { record, lng, lat, tile } = normalizeNameRecord(raw, { lang });
    const id = raw.id && ID_RE.test(String(raw.id)) ? String(raw.id) : makePlaceId(record, lng, lat);
    const root = Array.isArray(raw.root) && raw.root.length >= 2 ? raw.root.map(String) : this.root;
    const path = [...root, tile, id];

    // System signing confirmation (NEVER silent — a program cannot write a name on its own word!)
    const label = pickName(record.name, lang);
    const byApp = Array.isArray(raw._by) && raw._by.length ? '/' + raw._by.join('/') : 'Map';
    const prompt = [
      `${byApp} requests signing a place name.`,
      `Name: ${label} (${record.kind})`,
      `Where: ${lat.toFixed(4)}, ${lng.toFixed(4)} · layer "${record.layer}"`,
      `Path: /${path.join('/')}`,
    ].join('\n');

    let approved = false;
    if (typeof k._mapConfirmSuggest === 'function') {
      approved = !!(await k._mapConfirmSuggest({ path, record, prompt, by: byApp }));
    } else if (typeof window !== 'undefined' && window.LT && window.LT.ui && typeof window.LT.ui.confirm === 'function') {
      approved = !!(await window.LT.ui.confirm(prompt));
    } else {
      return { ok: false, why: 'Confirmation required' };
    }
    if (!approved) return { ok: false, why: 'Cancelled' };

    const claim = await k.db.writeJSON(path, record, { kind: 'map-name', name: label, layer: record.layer });
    const entry = await this.resolvePath(path, record.layer);
    if (entry) this.index.put(entry);
    if (k.pushClaim) k.pushClaim(path).catch(() => {});
    if (this._onChange) this._onChange(path, entry);
    return { ok: true, id, path, tile, hash: claim && claim.hash ? claim.hash : '', record };
  }

  /** Contract method `geocode(query)` — coordinates or multilingual name search. */
  geocode(query, opts = {}) {
    const o = typeof query === 'object' && query ? query : { q: query };
    const q = String(o.q || o.query || '').trim();
    const layer = o.layer || opts.layer || DEFAULT_LAYER;
    const layers = o.layers || opts.layers || null;
    const lang = o.lang || opts.lang || currentLang(typeof window !== 'undefined' ? window.LT : null);
    const limit = Math.max(1, Math.min(50, Number(o.limit || opts.limit) || 12));
    if (!q) return [];

    // Direct coordinate query "lat, lng"
    const m = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(q);
    if (m) {
      const lat = normLat(Number(m[1])), lng = normLng(Number(m[2]));
      return [{ id: `coord-${lat}-${lng}`, path: null, kind: 'place', at: { lng, lat }, lng, lat, name: { [lang]: `${lat}, ${lng}` }, label: `${lat}, ${lng}`, rank: 4, layer, standing: 0, source: 'coord' }];
    }

    const hits = this.index.search(q, { layer, layers, limit });
    return hits.map((it) => ({
      id: it.id,
      path: it.path,
      kind: it.kind,
      at: it.at,
      lng: it.lng,
      lat: it.lat,
      name: it.name,
      label: pickName(it.name, lang),
      rank: it.rank,
      layer: it.layer,
      standing: it.standing || 0,
      source: it.source || 'signed',
    }));
  }

  /** Nearest named feature around `(lng, lat)`. */
  nearest(lng, lat, opts = {}) {
    const lang = opts.lang || currentLang(typeof window !== 'undefined' ? window.LT : null);
    const hit = this.index.nearest(normLng(lng), normLat(lat), {
      layer: opts.layer || DEFAULT_LAYER,
      layers: opts.layers || null,
      maxKm: Math.min(500, Math.max(0.5, Number(opts.maxKm) || 200)),
    });
    if (!hit) return null;
    return {
      id: hit.item.id,
      path: hit.item.path,
      kind: hit.item.kind,
      label: pickName(hit.item.name, lang),
      name: hit.item.name,
      lng: hit.item.lng,
      lat: hit.item.lat,
      distM: hit.distM,
      layer: hit.item.layer,
      source: hit.item.source || 'signed',
    };
  }
}
