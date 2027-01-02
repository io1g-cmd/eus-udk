/* parts/earth-view/geo.mjs — Pure spherical geodetic math for earth-view (`map@1`).
 * Zero game-state imports; depends only on parts/helpers/fixedmath.mjs. */

import { fpSinDeg, fpCosDeg, fpAtan2Rad, fpSqrt, fpHypot } from './fixedmath.mjs';

export const R_EARTH_M = 6371000;
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function normLat(lat) {
  const v = Number(lat);
  if (!Number.isFinite(v)) return 0;
  return v < -85 ? -85 : v > 85 ? 85 : v;
}

export function normLng(lng) {
  let v = Number(lng);
  if (!Number.isFinite(v)) return 0;
  v = ((v + 180) % 360 + 360) % 360 - 180;
  return v === -180 ? 180 : v;
}

/** Unit-sphere (or scaled radius) Cartesian position: +Y north, +Z prime meridian (0E), +X 90E. */
export function lngLatToVec3(lng, lat, radius = 1) {
  const la = lat * D2R;
  const lo = lng * D2R;
  const cLat = Math.cos(la);
  return [
    radius * cLat * Math.sin(lo),
    radius * Math.sin(la),
    radius * cLat * Math.cos(lo),
  ];
}

export function vec3ToLngLat(x, y, z) {
  const r = Math.hypot(x, y, z) || 1;
  const lat = Math.asin(Math.max(-1, Math.min(1, y / r))) * R2D;
  const lng = Math.atan2(x, z) * R2D;
  return { lat: +lat.toFixed(5), lng: +normLng(lng).toFixed(5) };
}

/** Haversine great-circle distance in metres between `{ lat, lng }` points. */
export function distanceM(a, b) {
  if (!a || !b) return 0;
  const dLat = (Number(b.lat) - Number(a.lat)) * D2R;
  const dLng = (Number(b.lng) - Number(a.lng)) * D2R;
  const s1 = Math.sin(dLat * 0.5);
  const s2 = Math.sin(dLng * 0.5);
  const h = s1 * s1 + fpCosDeg(Number(a.lat)) * fpCosDeg(Number(b.lat)) * s2 * s2;
  const c = 2 * fpAtan2Rad(fpSqrt(Math.min(1, Math.max(0, h))), fpSqrt(Math.max(0, 1 - h)));
  return Math.round(R_EARTH_M * c);
}

export function boundsOf(points) {
  if (!Array.isArray(points) || !points.length) return { south: -85, west: -180, north: 85, east: 180 };
  let south = 90, north = -90, west = 180, east = -180;
  for (const p of points) {
    if (!p || typeof p.lat !== 'number' || typeof p.lng !== 'number') continue;
    if (p.lat < south) south = p.lat;
    if (p.lat > north) north = p.lat;
    if (p.lng < west) west = p.lng;
    if (p.lng > east) east = p.lng;
  }
  return { south, west, north, east };
}

/** Map standard web zoom (1..18) smoothly to camera altitude above Earth's surface (space 18,000 km -> ground 40 m). */
export function zoomToAltM(zoom) {
  const z = Math.max(1, Math.min(18, Number(zoom) || 3));
  // z=1 -> ~18,000 km (full globe), z=5 -> ~1,200 km, z=10 -> ~38 km, z=14 -> ~2.4 km, z=18 -> ~150 m
  return Math.round(18000000 * Math.pow(0.5, z - 1));
}

export function altMToZoom(altM) {
  const a = Math.max(40, Math.min(25000000, Number(altM) || 5000000));
  return +Math.max(1, Math.min(18, 1 + Math.log2(18000000 / a))).toFixed(2);
}

/** Sample a smooth spherical great-circle arc between consecutive `{ lat, lng }` waypoints. */
export function greatCircleArc(points, radius = 1, lift = 0.004, stepsPerSeg = 24) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const out = [];
  for (let s = 0; s < points.length - 1; s++) {
    const a = lngLatToVec3(points[s].lng, points[s].lat, 1);
    const b = lngLatToVec3(points[s + 1].lng, points[s + 1].lat, 1);
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    const omega = Math.acos(dot);
    const sinO = Math.sin(omega);
    const nSteps = Math.max(4, Math.min(64, Math.ceil((omega / Math.PI) * stepsPerSeg * 3)));
    for (let i = 0; i <= nSteps; i++) {
      if (s > 0 && i === 0) continue;
      const t = i / nSteps;
      let x, y, z;
      if (sinO < 1e-5) {
        x = a[0] * (1 - t) + b[0] * t;
        y = a[1] * (1 - t) + b[1] * t;
        z = a[2] * (1 - t) + b[2] * t;
      } else {
        const k0 = Math.sin((1 - t) * omega) / sinO;
        const k1 = Math.sin(t * omega) / sinO;
        x = a[0] * k0 + b[0] * k1;
        y = a[1] * k0 + b[1] * k1;
        z = a[2] * k0 + b[2] * k1;
      }
      const len = Math.hypot(x, y, z) || 1;
      const arcLift = radius * (1 + lift * (1 + Math.sin(Math.PI * t) * Math.min(3, omega * 2)));
      out.push([(x / len) * arcLift, (y / len) * arcLift, (z / len) * arcLift]);
    }
  }
  return out;
}

export function geodesicCircle(center, radiusM, sphereRadius = 1, segments = 48) {
  if (!center || !Number.isFinite(radiusM) || radiusM <= 0) return [];
  const ang = Math.min(Math.PI * 0.45, radiusM / R_EARTH_M);
  const lat0 = center.lat * D2R;
  const lng0 = center.lng * D2R;
  const sinLat0 = Math.sin(lat0), cosLat0 = Math.cos(lat0);
  const sinA = Math.sin(ang), cosA = Math.cos(ang);
  const out = [];
  for (let i = 0; i <= segments; i++) {
    const brg = (i / segments) * Math.PI * 2;
    const lat = Math.asin(Math.max(-1, Math.min(1, sinLat0 * cosA + cosLat0 * sinA * Math.cos(brg))));
    const lng = lng0 + Math.atan2(Math.sin(brg) * sinA * cosLat0, cosA - sinLat0 * Math.sin(lat));
    out.push(lngLatToVec3(lng * R2D, lat * R2D, sphereRadius * 1.003));
  }
  return out;
}

export { fpSinDeg, fpCosDeg, fpHypot };
