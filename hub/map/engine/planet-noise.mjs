/* tools/planet-noise.mjs — the four ground noise layers of planet-look-glsl.mjs, readable from JavaScript.
 *
 * The shader and the terrain read the same 512x512 bytes at the same planet coordinates, so a coast bend or a hill drawn
 * by the GPU is the one a player walks on. Only + - * / and floor are used for positions (no Math.sin), which every
 * engine evaluates to the same bits. No three.js. */
export const S = 512, BIG_WRAP = 131072, RE = 6371000;
const TAU = 6.283185307179586;

/* sine from basic arithmetic: |error| < 4e-6 */
export function dsin(x) {
  let t = x / TAU; t = (t - Math.floor(t + 0.5)) * 4;             // quarter turns, -2..2
  if (t > 1) t = 2 - t; else if (t < -1) t = -2 - t;
  const q = t * t;
  return t * (1.5707963185 + q * (-0.6459637111 + q * (0.0796896793 + q * (-0.0046737656 + q * 0.0001514842))));
}
export const dcos = x => dsin(x + TAU / 4);

function hashGrad(x, y, seed) {
  let n = (Math.imul(x, 1597334677) ^ Math.imul(y, 3812015801 | 0) ^ Math.imul(seed, 958689277)) >>> 0;
  n = Math.imul(n ^ (n >>> 15), 2246822519) >>> 0; n = (n ^ (n >>> 13)) >>> 0;
  return (n / 4294967296) * Math.PI * 2;
}
const fix = v => Math.round(v * 1048576) / 1048576;
export function addNoise(out, per, amp, seed, ridged = false) {
  const gx = new Float32Array(per * per), gy = new Float32Array(per * per);
  for (let y = 0; y < per; y++) for (let x = 0; x < per; x++) { const a = hashGrad(x, y, seed); gx[y * per + x] = fix(Math.cos(a)); gy[y * per + x] = fix(Math.sin(a)); }
  for (let y = 0; y < S; y++) {
    const fy = (y / S) * per, y0 = fy | 0, y1 = (y0 + 1) % per, v = fy - y0, sv = v * v * v * (v * (v * 6 - 15) + 10);
    for (let x = 0; x < S; x++) {
      const fx = (x / S) * per, x0 = fx | 0, x1 = (x0 + 1) % per, u = fx - x0, su = u * u * u * (u * (u * 6 - 15) + 10);
      const a = y0 * per + x0, b = y0 * per + x1, c = y1 * per + x0, d = y1 * per + x1;
      const n0 = gx[a] * u + gy[a] * v, n1 = gx[b] * (u - 1) + gy[b] * v, n2 = gx[c] * u + gy[c] * (v - 1), n3 = gx[d] * (u - 1) + gy[d] * (v - 1);
      const p = n0 + (n1 - n0) * su, q = n2 + (n3 - n2) * su, n = (p + (q - p) * sv) * 1.5;
      out[y * S + x] += amp * (ridged ? 0.55 - 2 * Math.abs(n) : n);
    }
  }
}
export function normalise(f, std) {
  let m = 0, v = 0;
  for (const q of f) m += q; m /= f.length;
  for (const q of f) v += (q - m) * (q - m);
  const k = std / Math.sqrt(v / f.length);
  for (let i = 0; i < f.length; i++) f[i] = (f[i] - m) * k;
}
/* height, independent variation, and the two slopes of the height, as bytes around 127.5 */
export function packBytes(height, second) {
  const du = new Float32Array(S * S), dv = new Float32Array(S * S), M = S - 1;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    du[y * S + x] = height[y * S + ((x + 1) & M)] - height[y * S + ((x - 1) & M)];
    dv[y * S + x] = height[((y + 1) & M) * S + x] - height[((y - 1) & M) * S + x];
  }
  normalise(height, 0.17); normalise(second, 0.17); normalise(du, 0.3); normalise(dv, 0.3);
  const d = new Uint8Array(S * S * 4), enc = v => { v = Math.round((v + 0.5) * 255); return v < 0 ? 0 : v > 255 ? 255 : v; };
  for (let i = 0; i < S * S; i++) { d[i * 4] = enc(height[i]); d[i * 4 + 1] = enc(second[i]); d[i * 4 + 2] = enc(du[i] * 0.5); d[i * 4 + 3] = enc(dv[i] * 0.5); }
  return d;
}
let bytes = null;
export function noiseBytes() {
  if (bytes) return bytes;
  const h = new Float32Array(S * S), g = new Float32Array(S * S);
  [[7, 1, 1], [13, 0.62, 1], [27, 0.36, 1], [54, 0.2, 0], [109, 0.11, 0], [211, 0.06, 0]].forEach(([p, a, r], i) => addNoise(h, p, a, 11 + i, !!r));
  [[6, 0.8], [14, 0.6], [29, 0.42], [59, 0.3], [118, 0.2], [223, 0.12]].forEach(([p, a], i) => addNoise(g, p, a, 71 + i));
  return bytes = packBytes(h, g);
}

const o2 = new Float64Array(2);   // a typed array: plain module numbers would be boxed on every write
function tap(u, v) {   // bilinear, repeating, as the GPU reads mip level 0
  const d = bytes, x = (u - Math.floor(u)) * S - 0.5, y = (v - Math.floor(v)) * S - 0.5, xf = Math.floor(x), yf = Math.floor(y), a = x - xf, b = y - yf;
  const x0 = xf & 511, x1 = (xf + 1) & 511, y0 = (yf & 511) << 9, y1 = ((yf + 1) & 511) << 9, i = (y0 | x0) << 2, j = (y0 | x1) << 2, k = (y1 | x0) << 2, l = (y1 | x1) << 2;
  const w0 = (1 - a) * (1 - b) / 255, w1 = a * (1 - b) / 255, w2 = (1 - a) * b / 255, w3 = a * b / 255;
  o2[0] = d[i] * w0 + d[j] * w1 + d[k] * w2 + d[l] * w3 - 0.5; o2[1] = d[i + 1] * w0 + d[j + 1] * w1 + d[k + 1] * w2 + d[l + 1] * w3 - 0.5;
}
const bend = (p, q, kp, kq, amp) => amp * (dsin(q * kp) + 0.5 * dsin(q * kp * 2 + p * kq + 1.7));   // one component of lkBend

/* Dominant plane of a unit direction, with the same wavy hand-over as the shader */
export function pickAxis(x, y, z) {
  const px = Math.abs(x), py = Math.abs(y), pz = Math.abs(z);   // clear cases need no waves
  if (px > py + 0.05 && px > pz + 0.05) return 0; if (py > px + 0.05 && py > pz + 0.05) return 1; if (pz > px + 0.05 && pz > py + 0.05) return 2;
  const ax = Math.abs(x + 0.02 * dsin(y * 37) + 0.004 * dsin(z * 411)), ay = Math.abs(y + 0.02 * dsin(z * 37) + 0.004 * dsin(x * 411)), az = Math.abs(z + 0.02 * dsin(x * 37) + 0.004 * dsin(y * 411));
  return ax > ay && ax > az ? 0 : ay > az ? 1 : 2;
}
/* Layers n1..n3 (x = height, y = variation) and plane position at unit direction (x, y, z), `up` metres above the sphere.
 * out: [n1x, n1y, n2x, n2y, n3x, n3y, axis, planeU, planeV] */
export function groundNoise(x, y, z, up, out) {
  if (!bytes) noiseBytes();
  const ax = pickAxis(x, y, z), a = ax === 0 ? y : x, b = ax === 2 ? y : z, gu = a * RE, gv = b * RE, r = RE + up;
  let u = a * r, v = b * r; const pu = u, pv = v; u -= Math.floor(u / BIG_WRAP) * BIG_WRAP; v -= Math.floor(v / BIG_WRAP) * BIG_WRAP;
  tap(5.77e-7 * gu - 3.32e-7 * gv, 3.32e-7 * gu + 5.77e-7 * gv); const n0x = o2[0], n0y = o2[1];
  tap(4.21e-6 * gu + 3.29e-6 * gv + bend(gu, gv, 1.51e-5, 1.27e-5, 0.05) + n0y * 0.04, -3.29e-6 * gu + 4.21e-6 * gv + bend(gv, gu, 1.27e-5, 1.51e-5, 0.05) + n0x * 0.04); const n1x = o2[0], n1y = o2[1];
  tap((5 * u - 3 * v) / BIG_WRAP + bend(u, v, 1.438107e-4, 9.587380e-5, 0.05) + n1x * 0.05, (3 * u + 5 * v) / BIG_WRAP + bend(v, u, 9.587380e-5, 1.438107e-4, 0.05) + n1y * 0.05); const n2x = o2[0], n2y = o2[1];
  tap((43 * u + 21 * v) / BIG_WRAP + bend(u, v, 1.006675e-3, 8.149273e-4, 0.05) + n2y * 0.05, (-21 * u + 43 * v) / BIG_WRAP + bend(v, u, 8.149273e-4, 1.006675e-3, 0.05) + n2x * 0.05);
  out[0] = n1x; out[1] = n1y; out[2] = n2x; out[3] = n2y; out[4] = o2[0]; out[5] = o2[1]; out[6] = ax; out[7] = pu; out[8] = pv;
  return out;
}
