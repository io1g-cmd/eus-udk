/* tools/terrain-synth.mjs — natural terrain from the coarse height grid (14 km cells, whole metres), without extra data.
 *
 *   1. A cubic B-spline through the cells: no creases, no steps, and the spread of the cells tells how hilly the place is.
 *   2. The exact shoreline (coast-field.mjs) decides land and water; heights run down to it.
 *   3. Hills in the size the grid cannot show come from the shader's own noise, scaled by that spread, so plains stay plain.
 * What 2 and 3 add between the cells is plausible, not surveyed. Heights are rounded to millimetres. Pure JavaScript. */
import { dsin, dcos, groundNoise } from './planet-noise.mjs';
import { coastAt, COAST_BEND, FAR_M } from './coast-field.mjs';
const RAD = 0.017453292519943295, clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v), ss = (a, b, x) => { x = clamp01((x - a) / (b - a)); return x * x * (3 - 2 * x); };

const wx = new Float64Array(4), wy = new Float64Array(4), sp = new Float64Array(4);
const basis = (t, w) => { const u = 1 - t, t2 = t * t, t3 = t2 * t; w[0] = u * u * u / 6; w[1] = (3 * t3 - 6 * t2 + 4) / 6; w[2] = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6; w[3] = t3 / 6; };
/* sp: mean land height, share of land cells, spread of the land heights, mean sea depth (<= 0) */
function spline(d, w, h, fx, fy, wrap, scale, offset) {
  const x0 = Math.floor(fx), y0 = Math.floor(fy); basis(fx - x0, wx); basis(fy - y0, wy);
  let L = 0, c = 0, q = 0, s = 0;
  for (let j = 0; j < 4; j++) {
    const y = y0 + j - 1, o = (y < 0 ? 0 : y >= h ? h - 1 : y) * w;
    for (let i = 0; i < 4; i++) {
      let x = x0 + i - 1; x = wrap ? (x < 0 ? x + w : x >= w ? x - w : x) : x < 0 ? 0 : x >= w ? w - 1 : x;
      const v = d[o + x] * scale + offset, k = wx[i] * wy[j];
      if (v > 0) { L += k * v; q += k * v * v; c += k; } else s += k * v;
    }
  }
  if (c > 1e-6) { L /= c; q = q / c - L * L; }
  sp[0] = L; sp[1] = c; sp[2] = q > 0 ? Math.sqrt(q) : 0; sp[3] = s;
}

const N = new Float64Array(9), C = new Float64Array(3);
export class TerrainSynth {
  /* grid: { data, w, h, scale, offset } equirectangular from (-180, 90); coast: field of coast-field.mjs */
  constructor(grid, coast) { this.g = grid; this.coast = coast; this.tile = null; this.shore = 0; this.lake = 0; this.hills = 0; }

  /* Use a loaded 10 degree survey tile (1.85 km cells); towards its edge it melts into the coarse grid. */
  useTile(t) { this.tile = t ? { d: t.elev, w: t.w, h: t.h, lng: t.lng0, lat: t.lat1, k: t.w / t.deg, deg: t.deg } : null; }

  /* metres above the sea; below 0 in the sea. Leaves the shore distance in .shore, .lake, and the added hills in .hills. */
  height(lng, lat) {
    const g = this.g, lon = (lng + 180) / 360, la = lat < -89.999 ? -89.999 : lat > 89.999 ? 89.999 : lat;
    const a = lng * RAD, b = la * RAD, cb = dcos(b); groundNoise(cb * dcos(a), dsin(b), -cb * dsin(a), 0, N);
    coastAt(this.coast, lng, la, C);
    const D = C[0] + C[1] * (COAST_BEND[0] * N[0] + COAST_BEND[1] * N[2] + COAST_BEND[2] * N[4]); this.shore = D; this.lake = C[2];
    const T = this.tile, tx = T ? lng - T.lng : -1, ty = T ? T.lat - la : -1, near = T ? ss(0.05, 0.5, Math.min(tx, ty, T.deg - tx, T.deg - ty)) : 0;
    let L = 0, c = 0, q = 0, s = 0;
    if (near > 0) { spline(T.d, T.w, T.h, tx * T.k - 0.5, ty * T.k - 0.5, false, 1, 0); L = sp[0]; c = sp[1]; q = sp[2]; s = sp[3]; }
    if (near < 1) {
      spline(g.data, g.w, g.h, (lon - Math.floor(lon)) * g.w - 0.5, (90 - la) / 180 * g.h - 0.5, true, g.scale, g.offset);
      if (near > 0) { sp[0] += (L - sp[0]) * near; sp[1] += (c - sp[1]) * near; sp[2] += (q - sp[2]) * near; sp[3] += (s - sp[3]) * near; }
    }
    if (D <= 0) { this.hills = 0; return Math.round((C[2] ? Math.max(0.2, sp[0]) : Math.min(sp[3], Math.max(-24, D * 0.002 - 0.05))) * 1000) / 1000; }
    const t = Math.min(1, D / 5000), run = t * (2 - t), hills = (sp[2] + 4) * (0.9 * N[0] + 1.5 * N[2] + 0.38 * N[4]);
    this.hills = hills * run;
    /* an island the grid does not contain rises from its own shore */
    const alone = C[2] ? 0 : (1 - ss(0.10, 0.45, sp[1])) * Math.min(90, D * 0.035) * Math.max(0.15, 0.9 + 2.2 * N[2] + 1.2 * N[4]);
    const h = C[2] ? sp[0] + this.hills : (sp[0] + hills) * run + alone;
    return Math.round(Math.max(Math.min(1.2, 0.3 + D * 0.002), h) * 1000) / 1000;
  }
}

