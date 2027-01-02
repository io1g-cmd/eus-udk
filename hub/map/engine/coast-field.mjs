/* tools/coast-field.mjs — exact signed distance to the vector coast and lake outlines, for JavaScript and for the shader.
 *
 * A distance map with 5 km cells loses most islands and closes narrow bays. Here every 0.25 degree cell lists the shore
 * segments that can touch it and whether its reference point is land. Distance = nearest listed segment; side = parity of
 * the segments crossed on the way to that reference point. Both programs below do the same arithmetic.
 *   index  Uint32 per cell: first << 8 | land << 7 | lake << 6 | count
 *   segs   Float32 RGBA: (lng0*100+18000) + (code+.5)/64, lat0, lng1, lat1 (degrees)
 *          code: 0-15 roughness of the detail | 16 lake | 32 islet too small for the source grid (a capsule, not a ring) */
export const INDEX_W = 1440, INDEX_H = 720;
const RAD = Math.PI / 180, KM = 111195, CELL = 360 / INDEX_W, PAD = 7500, REF = [0.5137, 0.5219];
export const FAR_M = 6500;                                  // beyond this only the side is known
export const COAST_BEND = [4200, 2600, 620];                // metres of shore shift per unit of the noise layers n1, n2, n3
export const isletM = amp => 260 + 34 * amp;                // half width of an islet capsule

export function buildCoastField(sets, west = () => 0) {     // sets: [coastLines, lakeLines]
  const N = INDEX_W * INDEX_H, flip = [new Uint8Array(N), new Uint8Array(N)], refs = [], S = [];
  sets.forEach((lines, lake) => { for (const { pts } of lines) {
    let area = 0, len = 0; const m = pts.length, my = Math.cos(pts[1] * RAD);
    for (let k = 0; k + 3 < m; k += 2) { area += (pts[k] - pts[0]) * (pts[k + 3] - pts[1]) - (pts[k + 2] - pts[0]) * (pts[k + 1] - pts[1]); len += Math.hypot((pts[k + 2] - pts[k]) * my, pts[k + 3] - pts[k + 1]); }
    const ring = pts[0] === pts[m - 2] && pts[1] === pts[m - 1], inner = len > 0 ? Math.abs(area) * my / len * KM : 0, islet = !lake && ring && inner < 260;
    if (lake && inner < 120) continue;
    const amp = islet ? Math.min(15, Math.round(len * KM / 700)) : ring ? Math.max(1, Math.min(15, Math.round(15 * inner / 2600))) : 15;
    for (let k = 0; k + 3 < m || k === 0; k += 2) {
      const x0 = pts[k], y0 = pts[k + 1], x1 = pts[k + 2] ?? x0, y1 = pts[k + 3] ?? y0;
      if ((x0 === x1 && y0 === y1 && !islet) || Math.abs(x1 - x0) > 180) continue;
      if (!islet) { const fy0 = (90 - y0) / CELL - REF[1], fy1 = (90 - y1) / CELL - REF[1], a = Math.min(fy0, fy1), b = Math.max(fy0, fy1);
        for (let r = Math.max(0, Math.ceil(a)); r < b && r < INDEX_H; r++) { const t = (r - fy0) / (fy1 - fy0), c = Math.max(0, Math.ceil((x0 + (x1 - x0) * t + 180) / CELL - REF[0])); if (c < INDEX_W) flip[lake][r * INDEX_W + c] ^= 1; } }
      if (Math.abs(x0) > 179.99 && Math.abs(x1) > 179.99 || y0 < -89 || y1 < -89) continue;   // map frame, not a shore
      const id = S.length; S.push([Math.round(x0 * 100 + 18000) + (amp + (lake ? 16 : 0) + (islet ? 32 : 0) + 0.5) / 64, y0, x1, y1]);
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / CELL)), pad = PAD / KM;
      for (let s = 0; s < n; s++) {
        const ax = x0 + (x1 - x0) * s / n, ay = y0 + (y1 - y0) * s / n, bx = x0 + (x1 - x0) * (s + 1) / n, by = y0 + (y1 - y0) * (s + 1) / n, mx = pad / Math.max(0.05, Math.cos(Math.max(Math.abs(ay), Math.abs(by)) * RAD));
        const c0 = Math.floor((Math.min(ax, bx) - mx + 180) / CELL), c1 = Math.floor((Math.max(ax, bx) + mx + 180) / CELL);
        for (let r = Math.max(0, Math.floor((90 - Math.max(ay, by) - pad) / CELL)), r1 = Math.min(INDEX_H - 1, Math.floor((90 - Math.min(ay, by) + pad) / CELL)); r <= r1; r++) for (let c = Math.max(0, c0); c <= c1 && c < INDEX_W; c++) refs.push(r * INDEX_W + c, id);
      }
    }
  } });
  /* bucket by counting; a segment registers once per cell because its pieces arrive in order */
  const count = new Uint32Array(N + 1), last = new Int32Array(N).fill(-1);
  for (let i = 0; i < refs.length; i += 2) { const c = refs[i]; if (last[c] !== refs[i + 1]) { last[c] = refs[i + 1]; count[c + 1]++; } }
  let most = 0; for (let i = 0; i < N; i++) { most = Math.max(most, count[i + 1]); count[i + 1] += count[i]; }
  if (most > 63) throw new Error('coast cell overflow ' + most);
  const at = count.slice(), segs = new Float32Array(count[N] * 4), index = new Uint32Array(N); last.fill(-1);
  for (let i = 0; i < refs.length; i += 2) { const c = refs[i], id = refs[i + 1]; if (last[c] === id) continue; last[c] = id; segs.set(S[id], at[c]++ * 4); }
  for (let r = 0, i = 0; r < INDEX_H; r++) { let land = west(90 - (r + REF[1]) * CELL), lake = 0; for (let c = 0; c < INDEX_W; c++, i++) { land ^= flip[0][i]; lake ^= flip[1][i]; index[i] = (count[i] << 8 | (land ^ lake) << 7 | lake << 6 | (count[i + 1] - count[i])) >>> 0; } }
  return { index, segs, most };
}

/* Steep country has a broken shore, flat country a smooth one. relief(lng, lat) in metres. */
export function roughenCoast(field, relief) {
  const s = field.segs;
  const n = s.length >> 2;
  let raw = field._rawAmp;
  if (!raw || raw.length !== n) {
    raw = field._rawAmp = new Uint8Array(n);
    for (let k = 0, i = 0; k < n; k++, i += 4) {
      const base = Math.floor(s[i]), code = Math.floor((s[i] - base) * 64);
      raw[k] = code & 15;
    }
  }
  for (let k = 0, i = 0; k < n; k++, i += 4) {
    const base = Math.floor(s[i]), code = Math.floor((s[i] - base) * 64); if (code & 32) continue;
    const r = Math.min(1, relief((base / 100 - 180 + s[i + 2]) / 2, (s[i + 1] + s[i + 3]) / 2) / 220);
    const amp = Math.max(1, Math.round(raw[k] * (0.38 + 0.62 * r)));
    s[i] = base + ((code & 16) + amp + 0.5) / 64;
  }
}

/* out: [signed metres (land > 0), roughness 0..1, 1 beside or in a lake] */
export function coastAt(field, lng, lat, out) {
  let fx = (lng + 180) / 360; fx -= Math.floor(fx); fx *= INDEX_W;
  const cx = Math.min(INDEX_W - 1, Math.floor(fx)), cy = Math.max(0, Math.min(INDEX_H - 1, Math.floor((90 - lat) / CELL))), e = field.index[cy * INDEX_W + cx], n = e & 63, s = field.segs;
  let land = e >>> 7 & 1; out[1] = 1; out[2] = e >>> 6 & 1;
  if (!n) { out[0] = land ? FAR_M : -FAR_M; return out; }
  lng = fx * CELL - 180;
  const mx = Math.cos(lat * RAD) * KM, rx = ((cx + REF[0]) * CELL - 180 - lng) * mx, ry = (90 - (cy + REF[1]) * CELL - lat) * KM;
  let best = 1e18, islet = -1e9, ampI = 0;
  for (let i = (e >>> 8) * 4, end = i + n * 4; i < end; i += 4) {
    const base = Math.floor(s[i]), code = Math.floor((s[i] - base) * 64), ax = (base / 100 - 180 - lng) * mx, ay = (s[i + 1] - lat) * KM, bx = (s[i + 2] - lng) * mx, by = (s[i + 3] - lat) * KM, vx = bx - ax, vy = by - ay;
    let t = -(ax * vx + ay * vy) / Math.max(vx * vx + vy * vy, 1); t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + vx * t, qy = ay + vy * t, d2 = qx * qx + qy * qy;
    if (code & 32) { const d = isletM(code & 15) - Math.sqrt(d2); if (d > islet) { islet = d; ampI = (code & 15) / 60; } continue; }
    if (d2 < best) { best = d2; out[1] = (code & 15) / 15; out[2] = code >>> 4 & 1; }
    if ((rx * ay - ry * ax >= 0) !== (rx * by - ry * bx >= 0) && (vy * ax - vx * ay >= 0) !== (vx * (ry - ay) - vy * (rx - ax) >= 0)) land ^= 1;
  }
  const d = Math.min(FAR_M, Math.sqrt(best)); out[0] = land ? d : -d;
  if (islet > out[0]) { out[0] = islet; out[1] = ampI; out[2] = 0; }
  return out;
}

/* The same for the shader. Rows from INDEX_H on in uRivIdx hold the coast cells; the segments follow the river ones. x: metres, y: roughness, z: lake */
export const COAST_GLSL = /* glsl */`
vec3 lkCoast(vec2 ll) {
  ivec2 c = ivec2(clamp(vec2(ll.x + 180.0, 90.0 - ll.y) * ${(1 / CELL).toFixed(1)}, vec2(0.0), vec2(${INDEX_W - 1}.0, ${INDEX_H - 1}.0)));
  uint e = texelFetch(uRivIdx, c + ivec2(0, ${INDEX_H}), 0).r;
  int n = int(e & 63u), o = int(e >> 8);
  bool land = (e & 128u) != 0u;
  vec3 res = vec3(${FAR_M}.0, 1.0, (e & 64u) != 0u ? 1.0 : 0.0);
  if (n == 0) return vec3(land ? res.x : -res.x, res.yz);
  vec2 m = vec2(cos(radians(ll.y)), 1.0) * ${KM}.0, r = (vec2((float(c.x) + ${REF[0]}) * ${CELL} - 180.0, 90.0 - (float(c.y) + ${REF[1]}) * ${CELL}) - ll) * m;
  float best = 1e18, islet = -1e9, ampI = 0.0;
  for (int i = 0; i < n; i++) {
    vec4 s = texelFetch(uRivSeg, ivec2((o + i) & 511, (o + i) >> 9), 0);
    int code = int(fract(s.x) * 64.0);
    vec2 a = (vec2(floor(s.x) * 0.01 - 180.0, s.y) - ll) * m, b = (s.zw - ll) * m, v = b - a, q = a + v * clamp(-dot(a, v) / max(dot(v, v), 1.0), 0.0, 1.0);
    float d2 = dot(q, q), amp = float(code & 15);
    if ((code & 32) != 0) { float d = 260.0 + 34.0 * amp - sqrt(d2); if (d > islet) { islet = d; ampI = amp / 60.0; } continue; }
    if (d2 < best) { best = d2; res.yz = vec2(amp / 15.0, (code & 16) != 0 ? 1.0 : 0.0); }
    if ((r.x * a.y - r.y * a.x >= 0.0) != (r.x * b.y - r.y * b.x >= 0.0) && (v.y * a.x - v.x * a.y >= 0.0) != (v.x * (r.y - a.y) - v.y * (r.x - a.x) >= 0.0)) land = !land;
  }
  res.x = min(res.x, sqrt(best)); if (!land) res.x = -res.x;
  return islet > res.x ? vec3(islet, ampI, 0.0) : res;
}
`;
