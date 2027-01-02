/* parts/earth-view/planet-look.mjs — Planet surface data maps & tileable detail textures fed by env-plain.mjs.
 *
 * Reads elevation, climate (CHELSA monthly normals + climElev), river/floodplain water, and
 * settlement density directly from the shared env-plain.mjs base.
 * Zero duplicate downloads, zero external worldtex dependency.
 *   uLookA (RGBA16F, 1440x720): elevation m (ocean < 0, land > 0), sea-level mean temp C, effective rain m, local relief m
 *   uLookB (RGBA8,   1440x720): DEM slope east, DEM slope north, settlement/farming density, 255
 *   uShore (R8, 8192x4096): signed distance to the vector shoreline; uRivIdx / uRivSeg: river centre-line segments per 0.25 deg cell
 *   uNoise / uCover / uCanopy (RGBA8, 512 tile): tileable multi-scale detail textures
 */
import * as THREE from 'three';
import { loadEnv, getEnv } from './env-plain.mjs';
import { SHORE_W, SHORE_H, INDEX_W, INDEX_H } from './globe-water.mjs';
import { waterSource, reliefOf } from './water-source.mjs';
import { roughenCoast } from './coast-field.mjs';
import { addNoise, normalise, packBytes, noiseBytes } from './planet-noise.mjs';

export const LOOK_W = 1440, LOOK_H = 720;
export const SLOPE_RANGE = 0.08;

const inBrowser = typeof window !== 'undefined' && typeof fetch === 'function';
const _livePlanetMaps = [];

/* Vector shorelines and rivers (globe-water.mjs), built once in a worker and shared by every material. */
let water = null;
export function globeWater(opts = {}) {
  if (water) return water;
  const tex = (data, w, h, format, type, internal) => { const t = new THREE.DataTexture(data, w, h, format, type); if (internal) t.internalFormat = internal; t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
  const nearest = t => { t.magFilter = t.minFilter = THREE.NearestFilter; t.wrapS = THREE.ClampToEdgeWrapping; return t; };
  water = { uShore: { value: tex(new Uint8Array(1), 1, 1, THREE.RedFormat, THREE.UnsignedByteType) }, uRivIdx: { value: nearest(tex(new Uint32Array(1), 1, 1, THREE.RedIntegerFormat, THREE.UnsignedIntType, 'R32UI')) }, uRivSeg: { value: nearest(tex(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType)) }, uVecWater: { value: 0 }, ready: Promise.resolve(false) };
  if (!inBrowser) return water;
  const src = waterSource(opts.baseUrl || '', opts);
  water.ready = Promise.all([src.all, src.coast]).then(([g, coast]) => {
    if (!g || !coast) return false;
    const shore = tex(g.shore, SHORE_W, SHORE_H, THREE.RedFormat, THREE.UnsignedByteType);
    Object.assign(shore, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4 });
    /* one pair of textures holds rivers and coast: cells below each other, segments behind each other */
    const nR = g.segW * g.segH, nC = coast.segs.length / 4, H2 = Math.ceil((nR + nC) / 512), index = new Uint32Array(INDEX_W * INDEX_H * 2), segs = new Float32Array(512 * H2 * 4);
    index.set(g.index); segs.set(g.segs); segs.set(coast.segs, nR * 4); for (let i = 0, n = coast.index.length; i < n; i++) index[n + i] = coast.index[i] + nR * 256;
    for (const k of ['uShore', 'uRivIdx', 'uRivSeg']) water[k].value.dispose();
    water.uShore.value = shore; water.uRivIdx.value = nearest(tex(index, INDEX_W, INDEX_H * 2, THREE.RedIntegerFormat, THREE.UnsignedIntType, 'R32UI')); water.uRivSeg.value = nearest(tex(segs, 512, H2, THREE.RGBAFormat, THREE.FloatType));
    water._coast = coast; water._nR = nR; water._segs = segs;
    water.uVecWater.value = 1; return true;
  });
  return water;
}

export function refreshGlobeWater(env) {
  const e = env || getEnv();
  if (!e || !water || !water._coast || !water._segs) return false;
  roughenCoast(water._coast, reliefOf(e));
  water._segs.set(water._coast.segs, water._nR * 4);
  water.uRivSeg.value.needsUpdate = true;
  return true;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapX = x => (x + LOOK_W) % LOOK_W;

/* Separate real sea from dry land below sea level: only large, deep-enough components below 0 m stay water. */
function classifySea(dem, srcW, srcH) {
  const N = LOOK_W * LOOK_H, elev = new Float32Array(N);
  for (let y = 0; y < LOOK_H; y++) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / LOOK_H));
    for (let x = 0; x < LOOK_W; x++) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / LOOK_W));
      const v = dem[sy * srcW + sx];
      elev[y * LOOK_W + x] = v === 0 ? 0.5 : v;
    }
  }
  // Caspian Sea surface lies 27 m below ocean sea level.
  for (let y = 168; y < 216; y++) for (let x = 904; x < 942; x++) elev[y * LOOK_W + x] += 27;
  const seen = new Uint8Array(N), stack = new Int32Array(N), comp = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (seen[s] || elev[s] >= 0) continue;
    let sp = 0, n = 0, low = 0;
    stack[sp++] = s; seen[s] = 1;
    while (sp > 0) {
      const i = stack[--sp], x = i % LOOK_W, y = (i / LOOK_W) | 0;
      comp[n++] = i;
      if (elev[i] < low) low = elev[i];
      const nb = [y * LOOK_W + wrapX(x + 1), y * LOOK_W + wrapX(x - 1), y > 0 ? i - LOOK_W : i, y < LOOK_H - 1 ? i + LOOK_W : i];
      for (const j of nb) if (!seen[j] && elev[j] < 0) { seen[j] = 1; stack[sp++] = j; }
    }
    if (n < 60 || low > -20) for (let k = 0; k < n; k++) elev[comp[k]] = 12;
  }
  return elev;
}

function boxBlur(src, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = 2 * r + 1;
  for (let y = 0; y < LOOK_H; y++) {
    const o = y * LOOK_W; let s = 0;
    for (let k = -r; k <= r; k++) s += src[o + wrapX(k)];
    for (let x = 0; x < LOOK_W; x++) { tmp[o + x] = s / n; s += src[o + wrapX(x + r + 1)] - src[o + wrapX(x - r)]; }
  }
  for (let x = 0; x < LOOK_W; x++) {
    const at = y => tmp[clamp(y, 0, LOOK_H - 1) * LOOK_W + x]; let s = 0;
    for (let k = -r; k <= r; k++) s += at(k);
    for (let y = 0; y < LOOK_H; y++) { out[y * LOOK_W + x] = s / n; s += at(y + r + 1) - at(y - r); }
  }
  return out;
}

function mipChain(data, w, h, Arr, avg) {
  const mips = [{ data, width: w, height: h }];
  while (w > 1 || h > 1) {
    const p = mips[mips.length - 1].data, nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), d = new Arr(nw * nh * 4);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const x0 = Math.min(w - 1, x * 2), x1 = Math.min(w - 1, x * 2 + 1);
      const y0 = Math.min(h - 1, y * 2) * w, y1 = Math.min(h - 1, y * 2 + 1) * w;
      for (let c = 0; c < 4; c++) d[(y * nw + x) * 4 + c] = avg(p[(y0 + x0) * 4 + c], p[(y0 + x1) * 4 + c], p[(y1 + x0) * 4 + c], p[(y1 + x1) * 4 + c]);
    }
    mips.push({ data: d, width: nw, height: nh });
    w = nw; h = nh;
  }
  return mips;
}

function dataTexture(data, w, h, type, wrapT) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, type);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = wrapT;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = false; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}

/* Fill uLookA and uLookB directly from the shared env-plain.mjs base (fast ~40 ms pass). */
function fillPlanetMapsFromEnv(env, texA, texB) {
  const s = env._s;
  const N = LOOK_W * LOOK_H;
  const elev = classifySea(s.elev, s.elevW, s.elevH);
  const A = new Float32Array(N * 4);
  const B = texB.image.data;

  // Coarse 360x180 settlement/popCap & floodplain moisture from env.grid (fast ~18 ms!)
  const PW = 360, PH = 180;
  const gEnv = env.grid({ w: PW, h: PH, fields: ['popCap', 'floodPlain', 'farming'] });

  let relief = new Float32Array(N);
  let people = new Float32Array(N);
  for (let y = 0; y < LOOK_H; y++) {
    const yu = Math.max(0, y - 1) * LOOK_W, yd = Math.min(LOOK_H - 1, y + 1) * LOOK_W, o = y * LOOK_W;
    const cosLat = Math.max(0.05, Math.cos((90 - (y + 0.5) * 0.25) * Math.PI / 180));
    const py = Math.min(PH - 1, y >> 2);
    for (let x = 0; x < LOOK_W; x++) {
      const xl = wrapX(x - 1), xr = wrapX(x + 1), e = Math.max(0, elev[o + x]);
      const w = Math.max(0, elev[o + xl]), ea = Math.max(0, elev[o + xr]), n = Math.max(0, elev[yu + x]), so = Math.max(0, elev[yd + x]);
      relief[o + x] = (Math.abs(w - e) + Math.abs(ea - e) + Math.abs(n - e) + Math.abs(so - e)) * 0.25;
      B[(o + x) * 4] = clamp(127.5 + 127.5 * (ea - w) / (55600 * cosLat) / SLOPE_RANGE, 0, 255);
      B[(o + x) * 4 + 1] = clamp(127.5 + 127.5 * (n - so) / 55600 / SLOPE_RANGE, 0, 255);
      const gi = py * PW + (x >> 2);
      // Real log-compressed HYDE popDens (keeps forested hills dark green so 100km->10000km stays continuous!)
      people[o + x] = clamp((Math.log1p(Math.max(0, gEnv.popCap[gi])) / Math.log1p(180)) * 0.68, 0, 0.85);
    }
  }

  const floor = boxBlur(boxBlur(elev, 4), 4);
  relief = boxBlur(relief, 1);
  people = boxBlur(boxBlur(people, 2), 2);

  const cw = s.climW, ch = s.climH;
  const rw = s.rivW, rh = s.rivH;
  for (let y = 0; y < LOOK_H; y++) {
    const fy = clamp((y + 0.5) / LOOK_H * ch - 0.5, 0, ch - 1.001), y0 = fy | 0;
    let ty = fy - y0; ty = ty * ty * (3 - 2 * ty);
    const ry = Math.min(rh - 1, Math.floor(((y + 0.5) * rh) / LOOK_H));
    for (let x = 0; x < LOOK_W; x++) {
      const fx = (x + 0.5) / LOOK_W * cw - 0.5, x0 = Math.floor(fx);
      let tx = fx - x0; tx = tx * tx * (3 - 2 * tx);
      const cx0 = ((x0 % cw) + cw) % cw, cx1 = (cx0 + 1) % cw;
      const i00 = y0 * cw + cx0, i10 = y0 * cw + cx1, i01 = (y0 + 1) * cw + cx0, i11 = (y0 + 1) * cw + cx1;
      const lerp2 = (arr) => (arr[i00] * (1 - tx) + arr[i10] * tx) * (1 - ty) + (arr[i01] * (1 - tx) + arr[i11] * tx) * ty;

      // Sea-level mean temperature (C): planet-look-glsl.mjs subtracts 0.006*max(h,0), so add back climElev lapse!
      const tClim = lerp2(s.tMeanQ) * 0.1;
      const cElev = lerp2(s.climElevQ);
      const tSea = tClim + Math.max(0, cElev) * 0.0058;

      // Effective precipitation (m/yr) INCLUDING river/floodplain recharge (so Nile Valley renders green from orbit!)
      let pMm = lerp2(s.pYearQ);
      const rx = Math.min(rw - 1, Math.floor(((x + 0.5) * rw) / LOOK_W));
      const rDist = s.riverDistKm[ry * rw + rx];
      const rSize = s.riverSizeQ[ry * rw + rx];
      if (rDist < 28 && rSize > 250 && elev[y * LOOK_W + x] > 0 && elev[y * LOOK_W + x] < 600) {
        const fl = (rSize / 1000) * Math.exp(-rDist / 24);
        pMm += fl * (pMm < 400 ? 380 : 900); // dry valleys get their green floor from the exact river line in the shader
      }

      const i = y * LOOK_W + x;
      const el = elev[i];
      // Deltas: the flat land between the arms of a great river in dry country is flooded every year
      if (pMm < 700 && rDist < 80 && el > 0 && el < 22) {
        let big = 0;
        for (let q = 0; q < 25; q++) { const j = Math.min(rh - 1, Math.max(0, ry + ((q / 5 | 0) - 2) * 2)) * rw + ((rx + (q % 5 - 2) * 2 + rw) % rw); if (s.riverSizeQ[j] > big) big = s.riverSizeQ[j]; }
        if (big >= 650) pMm += 900 * Math.exp(-rDist / 60) * (1 - el / 30);
      }
      A[i * 4] = el < -10 ? el + (Math.min(-10, floor[i]) - el) * clamp((-10 - el) / 60, 0, 1) : el;
      A[i * 4 + 1] = tSea;
      A[i * 4 + 2] = pMm / 1000;
      A[i * 4 + 3] = relief[i];
      B[i * 4 + 2] = clamp(people[i] * 255, 0, 255);
      B[i * 4 + 3] = 255;
    }
  }

  const half = THREE.DataUtils.toHalfFloat;
  texA.mipmaps = mipChain(A, LOOK_W, LOOK_H, Float32Array, (a, b, c, d) => (a + b + c + d) * 0.25).map(m => {
    const h = new Uint16Array(m.data.length);
    for (let i = 0; i < h.length; i++) h[i] = half(m.data[i]);
    return { data: h, width: m.width, height: m.height };
  });
  texA.image = { data: texA.mipmaps[0].data, width: LOOK_W, height: LOOK_H };
  texB.mipmaps = mipChain(B, LOOK_W, LOOK_H, Uint8Array, (a, b, c, d) => (a + b + c + d + 2) >> 2);
  texA.needsUpdate = true;
  texB.needsUpdate = true;
}

export function refreshPlanetMaps(env) {
  const e = env || getEnv();
  if (!e) return false;
  for (const m of _livePlanetMaps) fillPlanetMapsFromEnv(e, m.texA, m.texB);
  return _livePlanetMaps.length > 0;
}

export function createPlanetMaps(dayTex, nightTex, opts = {}) {
  const N = LOOK_W * LOOK_H * 4;
  const texA = dataTexture(new Uint16Array(N), LOOK_W, LOOK_H, THREE.HalfFloatType, THREE.ClampToEdgeWrapping);
  const texB = dataTexture(new Uint8Array(N), LOOK_W, LOOK_H, THREE.UnsignedByteType, THREE.ClampToEdgeWrapping);
  texA.anisotropy = texB.anisotropy = 4;
  const entry = { texA, texB };
  _livePlanetMaps.push(entry);
  const dispose = () => {
    const idx = _livePlanetMaps.indexOf(entry);
    if (idx >= 0) _livePlanetMaps.splice(idx, 1);
    texA.dispose();
    texB.dispose();
  };

  const existing = getEnv();
  if (existing) {
    fillPlanetMapsFromEnv(existing, texA, texB);
    return { texA, texB, ready: Promise.resolve(true), dispose };
  }
  const loadOpts = { baseUrl: opts.baseUrl || '', fastStart: !!opts.fastStart, skipBiota: !!opts.skipBiota };
  const ready = (inBrowser ? loadEnv(loadOpts).catch(() => null) : Promise.resolve(null)).then(env => {
    if (env) fillPlanetMapsFromEnv(env, texA, texB);
    return !!env;
  });
  return { texA, texB, ready, dispose };
}

/* ── Tileable detail textures (baked once on the CPU, about 100 ms) ───────────────────────── */
const S = 512;
function packTexture(height, second, aniso) { return tileTexture(packBytes(height, second), aniso); }
function tileTexture(d, aniso) {
  const t = dataTexture(d, S, S, THREE.UnsignedByteType, THREE.RepeatWrapping);
  t.mipmaps = mipChain(d, S, S, Uint8Array, (a, b, c, e) => (a + b + c + e + 2) >> 2);
  t.anisotropy = aniso;
  return t;
}

const bakeNoise = () => tileTexture(noiseBytes(), 4);

function bakeCover() {
  const h = new Float32Array(S * S), g = new Float32Array(S * S);
  [[9, 0.5], [31, 0.35], [83, 0.3], [170, 0.25]].forEach(([p, a], i) => addNoise(h, p, a, 131 + i));
  normalise(h, 0.13);
  addNoise(g, 8, 0.35, 171); addNoise(g, 23, 0.25, 172);
  let s = 0x2f6e2b1;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let k = 0; k < 7600; k++) {
    let x = rnd() * S, y = rnd() * S, a = rnd() * Math.PI * 2;
    const tuft = 0.5 + h[((y | 0) * S) + (x | 0)] * 1.6;
    if (rnd() > tuft) continue;
    const len = 9 + rnd() * 26, bend = (rnd() - 0.5) * 0.07, top = 0.25 + rnd() * 0.6, hue = (rnd() - 0.5) * 0.9, wide = 0.35 + rnd() * 0.8;
    for (let t = 0; t < len; t++) {
      const f = t / len, r = wide * (1 - f * 0.75), lift = top * (0.35 + 0.65 * Math.sin(Math.min(1, f * 1.25) * Math.PI * 0.8));
      const cx = Math.round(x), cy = Math.round(y);
      for (let q = 0; q < 9; q++) {
        const px = cx + (q % 3) - 1, py = cy + ((q / 3) | 0) - 1, i = (py & (S - 1)) * S + (px & (S - 1));
        const off = Math.abs((py - y) * Math.cos(a) - (px - x) * Math.sin(a)), w = Math.min(1, r + 0.7 - off);
        if (w > 0 && lift * w > h[i]) { h[i] = lift * w; g[i] = hue; }
      }
      a += bend; x += Math.cos(a); y += Math.sin(a);
    }
  }
  return packTexture(h, g, 8);
}

function bakeCanopy() {
  const h = new Float32Array(S * S).fill(-0.45), g = new Float32Array(S * S), leaf = new Float32Array(S * S);
  addNoise(leaf, 61, 0.5, 201); addNoise(leaf, 149, 0.5, 202);
  let s = 0x51c3a97;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let k = 0; k < 11000; k++) {
    const x = rnd() * S, y = rnd() * S, r = 2.6 + 5.4 * rnd() * rnd(), top = rnd() * 0.55 + r * 0.05, hue = rnd() - 0.5, R = Math.ceil(r);
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const q = ((Math.floor(y) + j) & (S - 1)) * S + ((Math.floor(x) + i) & (S - 1));
      const d2 = ((i * i + j * j) / (r * r)) * (1 + 1.1 * leaf[q]); if (d2 >= 1) continue;
      const v = top + 0.75 * Math.sqrt(1 - d2) - 0.4;
      if (v > h[q]) { h[q] = v; g[q] = hue; }
    }
  }
  for (let i = 0; i < h.length; i++) h[i] += leaf[i] * 0.6;
  return packTexture(h, g, 4);
}

let detail = null;
export function detailTextures() {
  if (!detail) detail = { noise: bakeNoise(), cover: bakeCover(), canopy: bakeCanopy() };
  return detail;
}
