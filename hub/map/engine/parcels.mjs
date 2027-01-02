/* tools/parcels.mjs — irregular farm parcels, once for the shader and once for the plants that stand on them.
 *
 * Land is divided into uneven blocks (about 700 m, bounded by lanes). Each block is ploughed one way: along the contour on
 * a slope, at right angles to a river nearby, outwards from the town, otherwise like its neighbours. Inside a block lie
 * strips of uneven width, cut into uneven lengths with slanted ends and slightly curved furrows. */
import { BIG_WRAP, RE, groundNoise } from './planet-noise.mjs';
import { INDEX_W, INDEX_H } from './coast-field.mjs';
const BLOCKS = 192, M = BIG_WRAP / BLOCKS;
export const WARP = [300, 62];                               // metres of bend from the noise layers n2, n3

/* Needs lkHash2, lkPick, lkAxis, uRivIdx, uRivSeg, uLookB, uTown of planet-look-glsl.mjs */
export const PARCEL_GLSL = slope => /* glsl */`
struct LkParcel { vec2 r, uv; float edge, tone; };
float lkCut(ivec2 k, int j) { return float(j) + 0.7 * lkHash2(k + ivec2(j * 7, j * 13)).x; }
// t: position in cells, returns cell number; lo, hi: its uneven borders
int lkSlot(ivec2 k, float t, out float lo, out float hi) {
  int j = int(floor(t)); if (t < lkCut(k, j)) j--;
  lo = lkCut(k, j); hi = lkCut(k, j + 1); return j;
}
// q: bent plane metres, wrap: plane metres minus wrapped metres (whole tiles)
LkParcel lkParcel(vec2 q, vec2 wrap, vec3 dir, float px) {
  LkParcel P; P.r = vec2(0.5); P.uv = vec2(0.0); P.edge = 99.0;
  vec2 g = floor(q / ${M.toFixed(5)}), c = vec2(0.0), c2 = vec2(0.0); float d1 = 1e12, d2 = 1e12; ivec2 id = ivec2(0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 k = g + vec2(i, j); ivec2 w = ivec2(mod(k, ${BLOCKS}.0)); vec2 o = (k + 0.12 + 0.76 * lkHash2(w + ivec2(911, 277))) * ${M.toFixed(5)}, e = q - o; float d = dot(e, e);
    if (d < d1) { d2 = d1; c2 = c; d1 = d; c = o; id = w; } else if (d < d2) { d2 = d; c2 = o; }
  }
  vec2 h = lkHash2(id * 3 + ivec2(5003, 41)); P.tone = h.x - 0.5;
  if (px > 45.0) return P;
  // direction of the furrows, as a doubled angle so that opposite directions agree
  vec2 near = lkHash2(id / 8 + ivec2(71, 1201)); float a0 = 6.2831853 * near.x + (h.y - 0.5) * 1.3; vec2 V = vec2(cos(a0), sin(a0)), G = c + wrap, w2 = G / ${RE}.0; 
  float w3 = sqrt(max(0.0, 1.0 - dot(w2, w2))) * sign(lkAxis == 0 ? dir.x : lkAxis == 1 ? dir.y : dir.z);
  vec3 dc = lkAxis == 0 ? vec3(w3, w2) : lkAxis == 1 ? vec3(w2.x, w3, w2.y) : vec3(w2, w3), east = normalize(vec3(dc.z, 0.0, -dc.x) + vec3(1e-6, 0.0, 0.0)), north = cross(dc, east);
  vec2 uv = vec2(atan(-dc.z, dc.x) / 6.28318530718 + 0.5, 0.5 - asin(clamp(dc.y, -1.0, 1.0)) / 3.14159265359), s = (textureLod(uLookB, uv, 0.0).rg - 0.5) * ${(2 * slope).toFixed(4)};
  float steep = length(s); vec2 f = lkPick(east * -s.y + north * s.x);                      // along the contour
  V = mix(V, vec2(f.x * f.x - f.y * f.y, 2.0 * f.x * f.y) / max(dot(f, f), 1e-9), smoothstep(0.0025, 0.008, steep));
  vec2 ll = vec2(uv.x * 360.0 - 180.0, 90.0 - uv.y * 180.0), m = vec2(cos(radians(ll.y)), 1.0) * 111195.0, rv = vec2(1.0, 0.0);
  uint e = texelFetch(uRivIdx, ivec2(clamp(vec2(ll.x + 180.0, 90.0 - ll.y) * ${(INDEX_W / 360).toFixed(1)}, vec2(0.0), vec2(${INDEX_W - 1}.0, ${INDEX_H - 1}.0))), 0).r; float best = 1e12;
  for (int i = 0, n = int(e & 63u), o = int(e >> 6); i < n; i++) {
    vec4 t = texelFetch(uRivSeg, ivec2((o + i) & 511, (o + i) >> 9), 0); vec2 a = (vec2(floor(t.x) * 0.01 - 180.0, t.y) - ll) * m, v = (t.zw - ll) * m - a, x = a + v * clamp(-dot(a, v) / max(dot(v, v), 1.0), 0.0, 1.0);
    if (dot(x, x) < best) { best = dot(x, x); rv = v; }
  }
  f = lkPick(east * -rv.y + north * rv.x);                                                  // at right angles to the river
  V = mix(V, vec2(f.x * f.x - f.y * f.y, 2.0 * f.x * f.y) / max(dot(f, f), 1e-9), 1.0 - smoothstep(1200.0, 2600.0, sqrt(best)));
  f = G - lkPick(uTown);
  V = mix(V, vec2(f.x * f.x - f.y * f.y, 2.0 * f.x * f.y) / max(dot(f, f), 1e-9), 1.0 - smoothstep(700.0, 1300.0, length(f)));
  float an = 0.5 * atan(V.y, V.x) + (h.x - 0.5) * 0.7; vec2 ax = vec2(cos(an), sin(an)), rel = q - c;
  float u = dot(rel, ax), v = dot(rel, vec2(-ax.y, ax.x)) + 5.0 * sin(u * 0.017 + h.y * 6.28), W = mix(32.0, 62.0, h.y), lo, hi, lo2, hi2;
  int row = lkSlot(id * 5 + ivec2(301, 7), v / W, lo, hi); vec2 hr = lkHash2(id * 11 + ivec2(row * 3 + 9001, row + 4001)); float L = mix(44.0, 125.0, hr.x), t = (u + 0.5 * (hr.y - 0.5) * v) / L + hr.y * 7.0;
  int col = lkSlot(id * 7 + ivec2(row * 17 + 7001, 59), t, lo2, hi2);
  P.r = lkHash2(id * 13 + ivec2(row * 31 + 6007, col * 37 + 6011)); P.uv = vec2((t - lo2) * L, v - lo * W);
  P.edge = min(min(min(v / W - lo, hi - v / W) * W, min(t - lo2, hi2 - t) * L), (d2 - d1) / max(2.0 * length(c2 - c), 1.0) - 2.4);
  return P;
}
`;

const mix = (a, b, t) => a + (b - a) * t, ss = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); }, mod = (a, n) => a - Math.floor(a / n) * n;
const H = [0, 0];
function hash2(x, y) { let n = Math.imul(Math.imul(x, 1597334677) ^ Math.imul(y, 3812015801 | 0), 1597334677) >>> 0; n = Math.imul(n ^ n >>> 15, 2246822519) >>> 0; n = (n ^ n >>> 13) >>> 0; H[0] = (n & 65535) / 65535; H[1] = (n >>> 16) / 65535; return H; }
const cut = (kx, ky, j) => j + 0.7 * hash2(kx + j * 7, ky + j * 13)[0];
const E2 = new Float64Array(2);
function slot(kx, ky, t) { let j = Math.floor(t); if (t < cut(kx, ky, j)) j--; E2[0] = cut(kx, ky, j); E2[1] = cut(kx, ky, j + 1); return j; }
const twice = (V, x, y, w) => { const l = Math.max(x * x + y * y, 1e-9); V[0] = mix(V[0], (x * x - y * y) / l, w); V[1] = mix(V[1], 2 * x * y / l, w); };

/* toPlanet(x, z) -> ECEF metres of the ground there; look: { slopeBytes, w, h, slopeRange, index, segs }; town: ECEF metres.
 * Returns parcel(x, z) -> { key, kind, edge }: kind is the crop number of the shader (< .64 green, < .80 flooded, < .91 ploughed, stubble). */
export function createParcels(toPlanet, look, town) {
  const blocks = new Map(), bends = new Map(), n = new Float64Array(9), G = 8;
  const bendAt = (i, j) => { const k = i * 65536 + j; let b = bends.get(k); if (!b) { if (bends.size > 60000) bends.clear(); const p = toPlanet(i * G, j * G), r = Math.hypot(...p); groundNoise(p[0] / r, p[1] / r, p[2] / r, r - RE, n); bends.set(k, b = [n[7] + n[2] * WARP[0] + n[4] * WARP[1], n[8] + n[3] * WARP[0] + n[5] * WARP[1], n[6]]); } return b; };
  const pick = (ax, x, y, z) => (ax === 0 ? [y, z] : ax === 1 ? [x, z] : [x, y]);
  function block(gx, gy, ax, sgn) {   // gx, gy: block number counted without wrapping
    const key = `${gx},${gy},${ax}`; let B = blocks.get(key); if (B) return B;
    const ix = mod(gx, BLOCKS), iy = mod(gy, BLOCKS), j = hash2(ix + 911, iy + 277), cx = (gx + .12 + .76 * j[0]) * M, cy = (gy + .12 + .76 * j[1]) * M;
    const h = [...hash2(ix * 3 + 5003, iy * 3 + 41)], a0 = 6.2831853 * hash2((ix >> 3) + 71, (iy >> 3) + 1201)[0] + (h[1] - .5) * 1.3, V = [Math.cos(a0), Math.sin(a0)];
    const u = cx / RE, v = cy / RE, w = Math.sqrt(Math.max(0, 1 - u * u - v * v)) * sgn, d = ax === 0 ? [w, u, v] : ax === 1 ? [u, w, v] : [u, v, w], el = Math.hypot(d[0], d[2]) || 1, E = [d[2] / el, 0, -d[0] / el], N = [d[1] * E[2], d[2] * E[0] - d[0] * E[2], -d[1] * E[0]];
    const turn = (x, y) => pick(ax, E[0] * -y + N[0] * x, N[1] * x, E[2] * -y + N[2] * x);
    const lng = Math.atan2(-d[2], d[0]) * 180 / Math.PI, lat = Math.asin(d[1]) * 180 / Math.PI, fx = (lng + 180) / 360 * look.w - .5, fy = (90 - lat) / 180 * look.h - .5, x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tap = c => { let s = 0; for (const [i, q, k] of [[0, 0, (1 - fx + x0) * (1 - fy + y0)], [1, 0, (fx - x0) * (1 - fy + y0)], [0, 1, (1 - fx + x0) * (fy - y0)], [1, 1, (fx - x0) * (fy - y0)]]) s += k * look.slopeBytes[(Math.max(0, Math.min(look.h - 1, y0 + q)) * look.w + mod(x0 + i, look.w)) * 4 + c]; return (s / 255 - .5) * 2 * look.slopeRange; };
    const sx = tap(0), sy = tap(1); twice(V, ...turn(sx, sy), ss(.0025, .008, Math.hypot(sx, sy)));
    const e = look.index[Math.floor((90 - lat) * INDEX_W / 360) * INDEX_W + Math.floor((lng + 180) * INDEX_W / 360)], mx = Math.cos(lat * Math.PI / 180) * 111195; let best = 1e12, rv = [1, 0];
    for (let i = 0; i < (e & 63); i++) { const o = ((e >>> 6) + i) * 4, s = look.segs, a = (Math.floor(s[o]) * .01 - 180 - lng) * mx, b = (s[o + 1] - lat) * 111195, p = (s[o + 2] - lng) * mx - a, q = (s[o + 3] - lat) * 111195 - b, t = Math.max(0, Math.min(1, -(a * p + b * q) / Math.max(p * p + q * q, 1))), D = (a + p * t) ** 2 + (b + q * t) ** 2; if (D < best) { best = D; rv = [p, q]; } }
    twice(V, ...turn(...rv), 1 - ss(1200, 2600, Math.sqrt(best)));
    const T = pick(ax, ...town), tx = cx - T[0], ty = cy - T[1]; twice(V, tx, ty, 1 - ss(700, 1300, Math.hypot(tx, ty)));
    const an = .5 * Math.atan2(V[1], V[0]) + (h[0] - .5) * .7; blocks.set(key, B = { cx, cy, ix, iy, h, c: Math.cos(an), s: Math.sin(an), W: mix(32, 62, h[1]) }); return B;
  }
  return (x, z) => {
    const i = Math.floor(x / G), j = Math.floor(z / G), a = x / G - i, b = z / G - j, p = bendAt(i, j), q = bendAt(i + 1, j), r = bendAt(i, j + 1), s = bendAt(i + 1, j + 1), ax = p[2];
    const at = k => (p[k] * (1 - a) + q[k] * a) * (1 - b) + (r[k] * (1 - a) + s[k] * a) * b, X = at(0), Y = at(1), gx = Math.floor(X / M), gy = Math.floor(Y / M), sgn = Math.sign(town[ax]) || 1;
    let B = null, B2 = null, d1 = 1e12, d2 = 1e12;
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const k = block(gx + u, gy + v, ax, sgn), d = (X - k.cx) ** 2 + (Y - k.cy) ** 2; if (d < d1) { d2 = d1; B2 = B; d1 = d; B = k; } else if (d < d2) { d2 = d; B2 = k; } }
    const rx = X - B.cx, ry = Y - B.cy, u = rx * B.c + ry * B.s, v = -rx * B.s + ry * B.c + 5 * Math.sin(u * .017 + B.h[1] * 6.28), row = slot(B.ix * 5 + 301, B.iy * 5 + 7, v / B.W), e1 = Math.min(v / B.W - E2[0], E2[1] - v / B.W) * B.W;
    const hr = hash2(B.ix * 11 + row * 3 + 9001, B.iy * 11 + row + 4001), h1 = hr[1], L = mix(44, 125, hr[0]), t = (u + .5 * (h1 - .5) * v) / L + h1 * 7, col = slot(B.ix * 7 + row * 17 + 7001, B.iy * 7 + 59, t), e2 = Math.min(t - E2[0], E2[1] - t) * L;
    const f = hash2(B.ix * 13 + row * 31 + 6007, B.iy * 13 + col * 37 + 6011);
    return { key: (Math.imul(B.ix * 193 + B.iy, 73856093) ^ Math.imul(row, 19349663) ^ Math.imul(col, 83492791)) >>> 0, kind: f[1], edge: Math.min(e1, e2, (d2 - d1) / Math.max(2 * Math.hypot(B2.cx - B.cx, B2.cy - B.cy), 1) - 2.4) };
  };
}
