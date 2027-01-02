/* tools/fixedmath.mjs — Pure-integer fixed-point math library for deterministic deterministic law modules.
 *
 * Zero Math.sin / Math.cos / Math.tan / Math.atan / Math.atan2 / Math.exp / Math.pow /
 * Math.log / Math.sqrt / Math.hypot / Math.random / Date.
 * Every operation uses exact integer arithmetic so Node, Chromium, Firefox, WebKit, and ARM/x64
 * produce bit-for-bit identical outputs.
 *
 * Conventions:
 *   - Q16 fixed-point: 1.0 === 65536 (FP = 65536, FP_SHIFT = 16)
 *   - Angles in millidegrees: 360 deg === 360000 (MDEG_FULL = 360000)
 *   - Coordinates in microdegrees (1e6 * deg) or millimetres (1000 * m)
 */

export const FP = 65536;
export const FP_HALF = 32768;
export const FP_SHIFT = 16;
export const MDEG_FULL = 360000;
export const LN2_Q16 = 45426; // round(ln(2) * 65536) = 45426.09

/** Deterministic integer rounding (round-half-away-from-zero, NaN/Inf -> 0). */
export function toInt(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  return v < 0 ? Math.ceil(v - 0.5) : Math.floor(v + 0.5);
}

export function clampInt(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Convert decimal value to Q16 integer. */
export function toQ16(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  return toInt(v * FP);
}

/** Convert Q16 integer back to fixed-decimal JS number (exact binary fraction). */
export function fromQ16(q) {
  return q / FP;
}

/** Exact integer floor(sqrt(n)) via pure-integer Newton iteration (safe up to 2^52 and BigInt). */
export function iSqrt(n) {
  if (typeof n === 'bigint') {
    if (n <= 0n) return 0n;
    if (n < 4n) return 1n;
    let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
    for (;;) {
      const nx = (x + n / x) >> 1n;
      if (nx >= x) return x;
      x = nx;
    }
  }
  const v = Math.floor(n);
  if (!(v > 0)) return 0;
  if (v < 4) return 1;
  if (v <= 0x7fffffff) {
    let x = 1 << ((33 - Math.clz32(v)) >> 1);
    let nx = (x + ((v / x) | 0)) >> 1;
    while (nx < x) { x = nx; nx = (x + ((v / x) | 0)) >> 1; }
    return x;
  }
  return Number(iSqrt(BigInt(v)));
}

/** Exact integer hypotenuse floor(sqrt(dx^2 + dy^2)) using BigInt to avoid overflow. */
export function iHypot(dx, dy) {
  const ax = BigInt(Math.abs(toInt(dx)));
  const ay = BigInt(Math.abs(toInt(dy)));
  if (ax === 0n) return Number(ay);
  if (ay === 0n) return Number(ax);
  return Number(iSqrt(ax * ax + ay * ay));
}

/** Pure-integer sine in Q16 ([-65536, 65536]) for angle in millidegrees. Max error < 2.5e-5. */
export function iSinQ16(mdeg) {
  let a = toInt(mdeg) % MDEG_FULL;
  if (a < 0) a += MDEG_FULL;
  let sign = 1;
  if (a >= 180000) { a -= 180000; sign = -1; }
  if (a > 90000) a = 180000 - a;
  if (a === 0) return 0;
  if (a === 90000) return sign * FP;
  const u = Math.trunc((a * 65536 + 45000) / 90000);
  const u2 = Math.trunc((u * u) / 65536);
  let acc = 11;
  acc = 307 - Math.trunc((acc * u2) / 65536);
  acc = 5222 - Math.trunc((acc * u2) / 65536);
  acc = 42334 - Math.trunc((acc * u2) / 65536);
  acc = 102944 - Math.trunc((acc * u2) / 65536);
  const val = Math.trunc((acc * u + 32768) / 65536);
  return sign * (val > FP ? FP : val);
}

/** Pure-integer cosine in Q16 ([-65536, 65536]) for angle in millidegrees. */
export function iCosQ16(mdeg) {
  return iSinQ16(toInt(mdeg) + 90000);
}

/** Pure-integer sine/cosine taking degrees (converted to millidegrees first). */
export function sinDegQ16(deg) { return iSinQ16(toInt(deg * 1000)); }
export function cosDegQ16(deg) { return iCosQ16(toInt(deg * 1000)); }

const ATAN_LUT = new Int32Array([
  0, 895, 1790, 2684, 3576, 4467, 5356, 6242, 7125, 8005, 8881, 9752, 10620, 11482, 12339, 13191,
  14036, 14875, 15708, 16534, 17354, 18166, 18970, 19767, 20556, 21337, 22109, 22874, 23629, 24376,
  25115, 25844, 26565, 27277, 27979, 28673, 29358, 30033, 30700, 31357, 32005, 32645, 33275, 33896,
  34509, 35112, 35707, 36293, 36870, 37438, 37999, 38550, 39094, 39629, 40156, 40675, 41186, 41689,
  42184, 42672, 43152, 43625, 44090, 44549, 45000,
]);

/** Pure-integer atan2(y, x) returning millidegrees in [-180000, 180000]. Max error < 0.005 deg. */
export function iAtan2Mdeg(yIn, xIn) {
  const y = toInt(yIn), x = toInt(xIn);
  if (x === 0 && y === 0) return 0;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  let deg;
  if (ax >= ay) {
    const scaled = Math.trunc((ay * 65536) / ax);
    const idx = scaled >> 10;
    const frac = scaled & 1023;
    deg = idx >= 64 ? 45000 : ATAN_LUT[idx] + Math.trunc(((ATAN_LUT[idx + 1] - ATAN_LUT[idx]) * frac) / 1024);
  } else {
    const scaled = Math.trunc((ax * 65536) / ay);
    const idx = scaled >> 10;
    const frac = scaled & 1023;
    const c = idx >= 64 ? 45000 : ATAN_LUT[idx] + Math.trunc(((ATAN_LUT[idx + 1] - ATAN_LUT[idx]) * frac) / 1024);
    deg = 90000 - c;
  }
  if (x < 0) deg = 180000 - deg;
  return y < 0 ? -deg : deg;
}

/** Pure-integer exp(xQ16 / 65536) in Q16 (supports up to exp(23) ~ 9.7e9 within JS safe integer). */
export function iExpQ16(xQ16) {
  const x = toInt(xQ16);
  if (x <= -1048576) return 0;          // exp(-16) < 1/65536
  if (x >= 1507328) return 1125899906842624; // cap at 2^50 in Q16 (~1.7e10)
  // k = round(x / LN2_Q16)
  const k = x >= 0 ? Math.trunc((x + (LN2_Q16 >> 1)) / LN2_Q16) : -Math.trunc((-x + (LN2_Q16 >> 1)) / LN2_Q16);
  const r = x - k * LN2_Q16; // |r| <= 22713 (~0.3466 in Q16)
  const rB = BigInt(r);
  const F = 65536n;
  let poly = F + (rB * F) / (5n * F);
  poly = F + (rB * poly) / (4n * F);
  poly = F + (rB * poly) / (3n * F);
  poly = F + (rB * poly) / (2n * F);
  poly = F + (rB * poly) / F;
  if (k >= 0) {
    const shifted = poly << BigInt(k);
    const CAP = 1125899906842624n;
    return shifted > CAP ? 1125899906842624 : Number(shifted);
  }
  const shift = BigInt(-k);
  if (shift >= 30n) return 0;
  return Number((poly + (1n << (shift - 1n))) >> shift);
}

/** Pure-integer natural log ln(xQ16 / 65536) in Q16 for xQ16 > 0.
 *  Normalizes x into [sqrt(0.5), sqrt(2)] via integer shifts, then evaluates atanh series in BigInt. */
export function iLnQ16(xQ16) {
  let x = BigInt(Math.max(1, toInt(xQ16)));
  let k = 0;
  // Normalize x into [46341, 92682] (~[0.7071, 1.4142] in Q16)
  while (x < 46341n) { x <<= 1n; k--; }
  while (x > 92682n) { x >>= 1n; k++; }
  // ln(m) = 2 * (t + t^3/3 + t^5/5 + t^7/7) where t = (m - 1) / (m + 1)
  const F = 65536n;
  const t = ((x - F) * F) / (x + F); // |t| <= 0.1716 * F
  const t2 = (t * t) / F;
  const t3 = (t2 * t) / F;
  const t5 = (t3 * t2) / F;
  const t7 = (t5 * t2) / F;
  const lnM = 2n * (t + t3 / 3n + t5 / 5n + t7 / 7n);
  return Number(BigInt(k) * BigInt(LN2_Q16) + lnM);
}

/** Pure-integer pow(baseQ16 / 65536, expQ16 / 65536) in Q16 (baseQ16 >= 0). */
export function iPowQ16(baseQ16, expQ16) {
  const b = toInt(baseQ16), e = toInt(expQ16);
  if (e === 0) return FP;
  if (b <= 0) return 0;
  if (b === FP) return FP;
  const lnB = BigInt(iLnQ16(b));
  const prod = Number((lnB * BigInt(e)) / 65536n);
  return iExpQ16(prod);
}

/** Pure-integer flat-Earth local distance in metres between two (lng, lat) degree pairs. */
export function iDistM(lng1, lat1, lng2, lat2) {
  const uLng1 = toInt(lng1 * 1e6), uLat1 = toInt(lat1 * 1e6);
  const uLng2 = toInt(lng2 * 1e6), uLat2 = toInt(lat2 * 1e6);
  const midLatMdeg = Math.trunc(((uLat1 + uLat2) / 2) / 1000);
  const cosLat = Math.max(1, iCosQ16(midLatMdeg));
  // 1 deg lat = 111195 m; 1e-6 deg = 0.111195 m -> compute in mm then / 1000
  const dyMm = Number((BigInt(uLat2 - uLat1) * 111195n) / 1000n);
  const dxMm = Number((BigInt(uLng2 - uLng1) * 111195n * BigInt(cosLat)) / (1000n * 65536n));
  return Math.trunc(iHypot(dxMm, dyMm) / 1000);
}

/** Convenience decimal wrappers backed 100% by pure-integer Q16 arithmetic (identical across all JS engines). */
export function fpExp(x) { return iExpQ16(toQ16(x)) / FP; }
export function fpExpm1(x) { return (iExpQ16(toQ16(x)) - FP) / FP; }
export function fpLn(x) { return x <= 0 ? -16 : iLnQ16(Math.max(1, toQ16(x))) / FP; }
export function fpLog1p(x) { return fpLn(1 + x); }
export function fpLog2(x) {
  if (x <= 0) return -16;
  return Number((BigInt(iLnQ16(Math.max(1, toQ16(x)))) * 65536n) / BigInt(LN2_Q16)) / FP;
}
export function fpLog10(x) {
  if (x <= 0) return -16;
  // ln(10) * 65536 = 150902
  return Number((BigInt(iLnQ16(Math.max(1, toQ16(x)))) * 65536n) / 150902n) / FP;
}
export function fpPow(b, e) { return iPowQ16(toQ16(b), toQ16(e)) / FP; }
export function fpSqrt(x) {
  if (!(x > 0)) return 0;
  // Scale by 2^32 in BigInt -> exact Q16 sqrt
  const scaled = BigInt(Math.max(0, toInt(x * FP))) << 16n;
  return Number(iSqrt(scaled)) / FP;
}
export function fpHypot(x, y) {
  return iHypot(toInt(x * 1000), toInt(y * 1000)) / 1000;
}
export function fpSinRad(rad) {
  // rad * 180000 / pi = rad * 57295.7795 mdeg
  return iSinQ16(toInt(rad * 57296)) / FP;
}
export function fpCosRad(rad) {
  return iCosQ16(toInt(rad * 57296)) / FP;
}
export function fpSinDeg(deg) { return iSinQ16(toInt(deg * 1000)) / FP; }
export function fpCosDeg(deg) { return iCosQ16(toInt(deg * 1000)) / FP; }
export function fpAtan2Rad(y, x) {
  // mdeg * pi / 180000 = mdeg * 17453 / 1e9
  const md = iAtan2Mdeg(toInt(y * 1000), toInt(x * 1000));
  return Math.trunc((md * 17453) / 1000) / 1e6;
}
