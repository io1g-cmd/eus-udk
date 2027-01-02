/* tools/planet-look-glsl.mjs — the one surface shader shared by planet.html and world.html.
 *
 * lkSurface() turns a point of the planet into albedo, relief and water; lkShade() lights it; lkAtmos() adds the air.
 * planet-material.mjs calls all three. planet-world-mat.mjs feeds the same surface into the three.js lights and
 * shadows near the ground and hands over to lkShade() with height, so both pages show the same planet.
 *   - Ground cover comes from climate, height, slope and settlement; water is decided per pixel from height alone.
 *   - Zero-mean noise layers at unrelated scales add detail and average out through mipmaps: no material swaps.
 *   - At most 10 texture reads per pixel (7 beyond a few hundred metres, 8 on water).
 * Positions are planet-fixed ECEF metres; rtc is the offset from the camera.
 */
import * as THREE from 'three';
import { R_EARTH } from './planet-math.mjs';
import { createPlanetMaps, detailTextures, globeWater, SLOPE_RANGE } from './planet-look.mjs';
import { INDEX_W, INDEX_H, SHORE_M, MAX_SEGS, RIVER_HALF, RIVER_BENDS, BEND_WRAP } from './globe-water.mjs';
import { COAST_GLSL, COAST_BEND, FAR_M } from './coast-field.mjs';
import { PARCEL_GLSL, WARP } from './parcels.mjs';

const DEFAULT_PBR_LAYERS = { dirt: 6, rock: 8, sand: 9 };

/* Texture layers sample a plane of planet-fixed metres. Each matrix is an integer lattice over the wrap length,
 * so wrapping the camera position (done in Float64) never shifts a texture. Returns a GLSL mat2 literal. */
const BIG_WRAP = 131072, FINE_WRAP = 2048;
const lattice = (a, b, wrap) => `mat2(${(a / wrap).toFixed(9)}, ${(b / wrap).toFixed(9)}, ${(-b / wrap).toFixed(9)}, ${(a / wrap).toFixed(9)})`;
const wrapTo = (v, m) => v - Math.floor(v / m) * m;

/* Uniforms of the shared surface. camECEF() returns the camera in Float64 planet metres; it is read, and wrapped,
 * whenever three.js uploads the uniforms. */
export function createLookUniforms({ worldDay, worldNight, camECEF, town = [0, 0, 0], fastStart = false, skipBiota = false, baseUrl = '', eraMaskUrl = undefined }) {
  const maps = createPlanetMaps(worldDay, worldNight, { fastStart, skipBiota, baseUrl });
  const detail = detailTextures();
  const { ready: waterReady, ...water } = globeWater({ fastStart, skipBiota, baseUrl, eraMaskUrl });
  const wrappedCam = (wrap) => {
    const out = new THREE.Vector3();
    return { get value() { const c = camECEF(); return out.set(wrapTo(c[0], wrap), wrapTo(c[1], wrap), wrapTo(c[2], wrap)); } };
  };
  return {
    ready: Promise.all([maps.ready, waterReady]).then(r => r[0]), // DEM-based maps and vector water in place
    maps,
    uniforms: {
      uLookA: { value: maps.texA }, uLookB: { value: maps.texB },
      uNoise: { value: detail.noise }, uCover: { value: detail.cover }, uCanopy: { value: detail.canopy },
      ...water,
      uTown: { value: new THREE.Vector3(...town) },
      uCamBig: wrappedCam(BIG_WRAP), uCamFine: wrappedCam(FINE_WRAP),
    },
  };
}

/* Needs from the host shader: sampler2DArray tA, float uTime, float uHasPbr, float uCamAlt, float uWeatherHaze. */
export function buildLookGlsl(layers = DEFAULT_PBR_LAYERS) {
  const L = { dirt: layers?.dirt ?? 6, rock: layers?.rock ?? 8, sand: layers?.sand ?? 9 };
  return /* glsl */`
uniform sampler2D uLookA, uLookB, uNoise, uCover, uCanopy;
uniform sampler2D uShore;
uniform highp usampler2D uRivIdx;
uniform highp sampler2D uRivSeg;
uniform float uVecWater;
uniform vec3 uCamBig, uCamFine, uTown;

const float LK_RE = ${R_EARTH.toFixed(1)};
const mat2 LK_M0 = mat2(5.77e-7, 3.32e-7, -3.32e-7, 5.77e-7);     // 1500 km tile
const mat2 LK_M1 = mat2(4.21e-6, -3.29e-6, 3.29e-6, 4.21e-6);     // 187 km
const mat2 LK_M2 = ${lattice(5, 3, BIG_WRAP)};      // 22 km
const mat2 LK_M3 = ${lattice(43, -21, BIG_WRAP)};   // 2.7 km
const mat2 LK_M4 = ${lattice(6, 3, FINE_WRAP)};     // 305 m
const mat2 LK_MC1 = ${lattice(1103, -437, FINE_WRAP)}; // 1.7 m
const mat2 LK_MC2 = ${lattice(307, 186, FINE_WRAP)};   // 5.7 m
const mat2 LK_MS = ${lattice(587, 251, FINE_WRAP)};    // 3.2 m
const mat2 LK_MW1 = ${lattice(26, 11, FINE_WRAP)};     // 73 m
const mat2 LK_MW2 = ${lattice(149, -97, FINE_WRAP)};   // 11.5 m

// Dominant planet axis: 0 = x, 1 = y, 2 = z
int lkAxis;
vec2 lkPick(vec3 p) { return lkAxis == 0 ? p.yz : lkAxis == 1 ? p.xz : p.xy; }
vec3 lkUnpick(vec2 g) { return lkAxis == 0 ? vec3(0.0, g) : lkAxis == 1 ? vec3(g.x, 0.0, g.y) : vec3(g, 0.0); }

// x: height, y: independent variation (both about +-0.5, mean 0), zw: gradient in the sampled plane
vec4 lkLayer(sampler2D t, mat2 m, vec2 p, vec2 off, vec2 gx, vec2 gy) {
  vec4 s = textureGrad(t, m * p + off, m * gx, m * gy) - 0.5;
  s.zw = 2.0 * (s.zw * m) / length(m[0]);
  return s;
}
// Long smooth bends hide the tile grid without curling the detail. k: whole waves over the wrap length.
vec2 lkBend(vec2 p, vec2 k, float amp) { return amp * (sin(p.yx * k) + 0.5 * sin(p.yx * k * 2.0 + p * k.yx + 1.7)); }
vec2 lkHash2(ivec2 p) {
  uvec2 q = uvec2(p) * uvec2(1597334677u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334677u;
  n ^= n >> 15; n *= 2246822519u; n ^= n >> 13;
  return vec2(float(n & 65535u), float(n >> 16)) / 65535.0;
}


/* Rivers as exact distances to centre-line segments: x = coverage of open water, y = closeness (0..1) to a great river.
 * ll: longitude, latitude in degrees; wob: small shift in metres that turns straight runs into bends; px: metres per pixel. */
vec2 lkRivers(vec2 ll, vec2 wob, float px) {
  ivec2 c = ivec2(clamp(vec2(ll.x + 180.0, 90.0 - ll.y) * ${(INDEX_W / 360).toFixed(1)}, vec2(0.0), vec2(${INDEX_W - 1}.0, ${INDEX_H - 1}.0)));
  uint e = texelFetch(uRivIdx, c, 0).r;
  int n = min(int(e & 63u), ${MAX_SEGS}), o = int(e >> 6);
  vec2 res = vec2(0.0), m = vec2(cos(radians(ll.y)), 1.0) * 111195.0;
  for (int i = 0; i < n; i++) {
    vec4 s = texelFetch(uRivSeg, ivec2((o + i) & 511, (o + i) >> 9), 0);
    float cls = fract(s.x) * 16.0;
    vec2 a = (vec2(floor(s.x) * 0.01 - 180.0, s.y) - ll) * m + wob, b = (s.zw - ll) * m + wob, v = b - a;
    float d = length(a + v * clamp(-dot(a, v) / max(dot(v, v), 1.0), 0.0, 1.0));
    float half_ = ${RIVER_HALF[0].toFixed(1)} + ${RIVER_HALF[1].toFixed(1)} * cls * cls;              // channel half width in metres
    float w = max(half_, 0.95 * px);                   // never thinner than about two pixels ...
    float a1 = clamp(half_ * 8.0 / px, 0.0, 1.0);      // ... but small streams fade instead of thickening
    res.x = max(res.x, a1 * (1.0 - smoothstep(w - 0.6 * px, w + 0.6 * px, d)));
    if (cls > 6.5) res.y = max(res.y, 1.0 - smoothstep(2500.0, 8500.0, d));
  }
  return res * (1.0 - smoothstep(2200.0, 5000.0, px));
}

${COAST_GLSL}${PARCEL_GLSL(SLOPE_RANGE)}
vec3 lkSky(float up, float day) {
  return mix(vec3(0.34, 0.45, 0.62), vec3(0.07, 0.17, 0.42), 1.0 - exp(-3.2 * max(up, 0.0))) * (0.10 + 0.90 * day);
}


// Surveyed data around the city: w land-use weight, hw height weight, h height, built streets and yards,
// y: height of the ground mesh, close: weight of the host's own near-ground layers, cut: where its height map carries the rivers. All zero on planet.html.
struct LkLocal { float w, hw, h, field, wood, built, close, cut, y; };
struct LkSurf {
  vec3 alb, bump, Ng;             // colour, relief slope (ECEF), large-scale normal
  float h, water, wet, farW, px;  // height, open water, flooded field, view-from-afar weight, metres per pixel
  float farm, forest, lamps, edge, grass;
  vec4 cell;                      // field: two random numbers, metres inside the plot
  vec3 crop, body, wave;          // plot colour, water colour, wave slope (ECEF)
};

LkSurf lkSurface(vec3 dir, vec3 rtc, vec3 vN, float dist, LkLocal loc) {
  LkSurf s;
  s.wet = 0.0; s.farm = 0.0; s.forest = 0.0; s.grass = 1.0; s.edge = 99.0; s.cell = vec4(0.0); s.bump = vec3(0.0);
  s.alb = vec3(0.0); s.crop = vec3(0.0); s.body = vec3(0.0); s.wave = vec3(0.0);
  // 1. Planet-fixed metre coordinates on the dominant axis plane (wavy hand-over between planes)
  vec3 ad = abs(dir + 0.02 * sin(dir.yzx * 37.0) + 0.004 * sin(dir.zxy * 411.0));
  lkAxis = ad.x > ad.y && ad.x > ad.z ? 0 : ad.y > ad.z ? 1 : 2;
  vec3 dx3 = dFdx(rtc), dy3 = dFdy(rtc);
  vec2 gx = lkPick(dx3), gy = lkPick(dy3);
  vec2 pG = lkPick(dir * LK_RE), pB = lkPick(uCamBig + rtc), pF = lkPick(uCamFine + rtc);
  float px = max(length(dx3), length(dy3)); // pixel footprint in metres

  // 2. Elevation, climate and settlement maps
  vec2 uv = vec2(atan(-dir.z, dir.x) / 6.28318530718 + 0.5, 0.5 - asin(clamp(dir.y, -1.0, 1.0)) / 3.14159265359);
  vec2 ux = dFdx(uv), uy = dFdy(uv);
  ux.x -= floor(ux.x + 0.5); uy.x -= floor(uy.x + 0.5); // no mip seam at the date line
  vec3 eastT = normalize(vec3(-dir.z, 0.0, -dir.x) * vec3(-1.0, 1.0, 1.0) + vec3(1e-6, 0.0, 0.0));
  vec3 northT = cross(dir, eastT);

  // 3. Detail layers of unrelated sizes and angles, each laid on gently bent coordinates
  vec4 n0 = lkLayer(uNoise, LK_M0, pG, vec2(0.0), gx, gy);
  vec4 n1 = lkLayer(uNoise, LK_M1, pG, lkBend(pG, vec2(1.51e-5, 1.27e-5), 0.05) + n0.yx * 0.04, gx, gy);
  vec4 n2 = lkLayer(uNoise, LK_M2, pB, lkBend(pB, vec2(1.438107e-4, 9.587380e-5), 0.05) + n1.xy * 0.05, gx, gy);
  vec4 n3 = lkLayer(uNoise, LK_M3, pB, lkBend(pB, vec2(1.006675e-3, 8.149273e-4), 0.05) + n2.yx * 0.05, gx, gy);

  // The maps have 28 km cells: reading them along bent lines keeps the cells from showing
  vec2 uvM = uv + (vec2(n1.x, n1.y) + 0.35 * n2.xy) * vec2(1.5 / 1440.0, 1.5 / 720.0);
  vec4 mapA = textureGrad(uLookA, uvM, ux, uy);
  vec4 mapB = textureGrad(uLookB, uvM, ux, uy);
  float relief = mapA.a;
  float hill = smoothstep(15.0, 260.0, relief);
  float h = mapA.r + (10.0 + 0.7 * relief) * (0.6 * n0.x + 0.9 * n1.x + 0.5 * n2.x + 0.12 * n3.x);
  h = mix(loc.y + (2.0 + 0.10 * relief) * n3.x, h, smoothstep(250.0, 1500.0, px));   // the ground itself while its mesh is fine enough
  // Shoreline: exact distance to the outlines while islands and inlets are larger than a pixel, the distance map beyond
  float shoreD = (textureGrad(uShore, uv, ux, uy).r - 128.0 / 255.0) * ${(SHORE_M * 255 / 127).toFixed(1)}, shoreK = 0.6;
  if (loc.hw >= 1.0) shoreD = loc.h > 0.0 ? 900.0 : -900.0;   // surveyed ground carries its own shore
  else if (uVecWater > 0.5 && px < 2000.0 && abs(shoreD) < 9000.0) {
    vec3 cst = lkCoast(vec2(uv.x * 360.0 - 180.0, 90.0 - uv.y * 180.0));
    float side = cst.x > 0.0 ? 1.0 : -1.0, w = smoothstep(800.0, 2000.0, px);
    cst.x = mix(cst.x, side * max(abs(cst.x), abs(shoreD)), smoothstep(4800.0, ${FAR_M}.0, abs(cst.x)));
    shoreD = mix(cst.x, shoreD, w); shoreK = mix(cst.y, shoreK, w);
  }
  shoreD += shoreK * (${COAST_BEND[0].toFixed(1)} * n1.x + ${COAST_BEND[1].toFixed(1)} * n2.x + ${COAST_BEND[2].toFixed(1)} * n3.x);
  float shorePx = max(1.0, fwidth(shoreD));
  if (uVecWater > 0.5) h = shoreD > 0.0 ? max(h, min(12.0, 0.3 + shoreD * 0.004)) : clamp(h, shoreD * 0.03, max(-24.0, shoreD * 0.002));   // the bed falls away from the shore
  h = mix(h, h < 0.0 ? mix(loc.h, h, smoothstep(0.0, -1.0, loc.h)) : loc.h, loc.hw);
  float shoreAA = max(0.25, fwidth(h));
  float water = clamp(0.5 - h / shoreAA, 0.0, 1.0);
  vec2 riv = vec2(0.0);
  if (uVecWater > 0.5) {
    water = mix(clamp(0.5 - shoreD / shorePx, 0.0, 1.0), water, smoothstep(0.02, 0.35, loc.hw));
    riv = lkRivers(vec2(uv.x * 360.0 - 180.0, 90.0 - uv.y * 180.0), ${RIVER_BENDS.map(([m, n, a]) => `lkBend(pB, vec2(${[m, n].map(v => (v * 2 * Math.PI / BEND_WRAP).toExponential(6)).join(', ')}), ${a.toFixed(1)})`).join(' + ')}, px);
    riv.x *= (1.0 - loc.cut) * (1.0 - water);
    water = max(water, riv.x);
  }

  // Terrain normal: true mesh normal close by, exaggerated DEM slope from high above
  float farW = smoothstep(4.0e3, 9.0e4, dist);
  vec2 dem = (mapB.rg - 0.5) * ${(2 * SLOPE_RANGE * 5).toFixed(3)};
  vec3 Ng = normalize(mix(vN, dir - eastT * dem.x - northT * dem.y, farW));


  s.h = h; s.water = water; s.farW = farW; s.px = px; s.Ng = Ng;
  s.lamps = smoothstep(0.62, 1.10, mapB.b + 1.1 * n0.y + 1.3 * n1.y + 0.5 * n2.y) * (1.0 - water);

  if (water < 1.0) {
    // 4a. Land cover from climate, height, slope and settlement
    float temp = mapA.g - 0.006 * max(h, 0.0) + 2.0 * n1.x;
    float arid = 1000.0 * mapA.b / (250.0 + 45.0 * max(temp, 0.0));
    arid += 1.1 * riv.y * smoothstep(1.0, 0.3, arid) * (1.0 - hill); // irrigated valley floor of a great river in dry land
    arid *= exp(0.8 * n0.y + 0.7 * n1.y + 0.5 * n2.y - 0.5 * hill * n1.x);
    float grass = smoothstep(0.10, 0.55, arid);
    float flatW = 1.0 - smoothstep(0.25, 0.75, hill + 1.1 * n1.x + 0.6 * n2.x);
    float farm = smoothstep(0.12, 0.42, mapB.b + 0.35 * n1.y) * flatW * smoothstep(0.4, 0.75, arid) * smoothstep(3.0, 9.0, temp);
    float patchy = n3.y * (1.0 - 0.85 * smoothstep(20.0, 110.0, px)); // sub-pixel copses blend instead of speckling
    float soft = 0.035 + 0.16 * smoothstep(12.0, 110.0, px);
    farm = smoothstep(0.35, 0.65, farm + 0.8 * (n2.y + 0.7 * patchy) * farm) * (1.0 - smoothstep(0.17 - soft, 0.17 + soft, patchy + 0.35 * n2.y + 0.25 * n1.y)); // groves stay between the fields
    float treeT = mix(-7.0, 2.0, smoothstep(1200.0, 3200.0, h)); // mountain tree lines are warmer than polar ones
    float forest = smoothstep(0.45, 1.5, arid) * smoothstep(treeT, treeT + 6.0, temp);
    forest *= 1.0 - 0.60 * mapB.b * (1.0 - 0.6 * hill);
    float fn = 0.55 * n1.y + 1.0 * n2.y + 1.0 * patchy - 0.35 * n2.x;
    forest = smoothstep(0.32, 0.68, forest + fn * (0.12 + 3.2 * forest * (1.0 - forest))) * (1.0 - farm);

    // Surveyed land use takes over near the city along an irregular line; both sides share one field grid
    if (loc.w > 0.0) {
      float lw = smoothstep(0.35, 0.65, loc.w + (1.3 * n2.y + 1.6 * n3.y + 0.5 * n3.x) * 4.0 * loc.w * (1.0 - loc.w));
      float lf = smoothstep(0.42, 0.58, loc.field);
      farm = smoothstep(0.30, 0.70, mix(farm, lf, lw)) * (1.0 - loc.built);
      forest = smoothstep(0.30, 0.70, mix(forest, smoothstep(0.42, 0.62, loc.wood) * (1.0 - lf), lw)) * (1.0 - farm) * (1.0 - loc.built);
    }

    // Tree crowns replace plain ground noise inside woods, so this stays one read and crowns shape the edge
    vec4 n4 = vec4(0.0);
    if (px < 40.0) {
      vec2 off = lkBend(pF, vec2(9.203885e-3, 6.135923e-3), 0.03) + n3.xy * 0.02;
      if (forest > 0.12) {
        n4 = lkLayer(uCanopy, LK_M4, pF, off, gx, gy);
        float crowns = 1.0 - smoothstep(1.0, 12.0, px);
        forest = mix(forest, smoothstep(0.40, 0.60, forest + n4.x * 0.8 * (1.0 - abs(2.0 * forest - 1.0))), crowns);
        farm *= 1.0 - forest * crowns;
      } else n4 = lkLayer(uNoise, LK_M4, pF, off, gx, gy);
    }

    float tropic = smoothstep(17.0, 25.0, temp), cold = 1.0 - smoothstep(1.0, 9.0, temp);
    vec3 soil = mix(vec3(0.135, 0.100, 0.066), vec3(0.160, 0.106, 0.066), tropic * smoothstep(0.5, 1.2, arid));
    soil = mix(mix(vec3(0.33, 0.255, 0.170), vec3(0.41, 0.295, 0.170), clamp(0.5 + 1.6 * n0.y + n1.x, 0.0, 1.0)), soil, smoothstep(0.03, 0.45, arid));
    vec3 grassC = mix(vec3(0.180, 0.150, 0.082), vec3(0.074, 0.093, 0.035), smoothstep(0.35, 1.15, arid + 0.8 * n3.y));
    grassC = mix(grassC, vec3(0.115, 0.108, 0.070), cold * 0.7);
    vec3 treeC = mix(vec3(0.046, 0.057, 0.023), vec3(0.032, 0.048, 0.018), smoothstep(1.2, 2.0, arid));
    treeC = mix(treeC, vec3(0.028, 0.043, 0.027), cold);
    vec3 rockC = mix(vec3(0.185, 0.172, 0.150), vec3(0.235, 0.190, 0.145), clamp(0.5 + 2.0 * n1.y, 0.0, 1.0));

    float steep = 1.0 - clamp(dot(vN, dir), 0.0, 1.0);
    float crag = hill * (0.35 + 1.1 * n2.x + 1.1 * n3.x) + 0.30 * (1.0 - grass) + 0.35 * smoothstep(2200.0, 4800.0, h) + 5.0 * steep;
    float rock = smoothstep(0.62, 0.95, crag) * (1.0 - 0.8 * forest) * (1.0 - farm);
    float shore = smoothstep(mix(3.5, 1.3, loc.hw), mix(0.6, 0.2, loc.hw), h + mix(5.0, 1.0, loc.hw) * n3.y) * (1.0 - farm) * smoothstep(-2.0, 6.0, temp);
    float snowT = mix(-11.0, -6.5, smoothstep(1500.0, 4000.0, h));
    float snow = smoothstep(snowT, snowT - 5.0, temp + 9.0 * n2.x * hill + 5.0 * n3.x) * mix(1.0, smoothstep(0.08, 0.35, arid), smoothstep(-16.0, -9.0, temp));

    float bare = mix(1.0, 0.12, grass);
    vec3 alb = mix(soil, grassC, clamp(grass * (0.85 + 1.2 * n3.x), 0.0, 1.0));

    // Small fields: a bent grid whose crops, floods and banks melt into their mean colour with distance
    float wet = 0.0;
    if (farm > 0.0) {
      LkParcel pc = lkParcel(pB + n2.xy * ${WARP[0].toFixed(1)} + n3.xy * ${WARP[1].toFixed(1)}, floor((pG - pB) / ${BIG_WRAP}.0 + 0.5) * ${BIG_WRAP}.0, dir, px);
      vec2 r = pc.r; s.cell = vec4(r, pc.uv); s.edge = pc.edge;
      float seen = 1.0 - smoothstep(6.0, 45.0, px);
      float bank = (1.0 - smoothstep(0.7, 1.3 + px, pc.edge + 1.2 * n3.x)) * seen;
      vec3 crop = r.y < 0.36 ? vec3(0.062, 0.090, 0.029) : r.y < 0.64 ? vec3(0.082, 0.098, 0.036) : r.y < 0.80 ? vec3(0.052, 0.056, 0.036) : r.y < 0.91 ? vec3(0.098, 0.080, 0.047) : vec3(0.108, 0.098, 0.046);
      crop *= 0.85 + 0.3 * r.x;
      wet = step(0.64, r.y) * step(r.y, 0.80) * seen * (1.0 - bank);
      crop = mix(vec3(0.069, 0.083, 0.034) * (1.0 + 0.34 * pc.tone * (1.0 - smoothstep(60.0, 260.0, px))), crop, seen);
      crop = mix(crop, vec3(0.058, 0.066, 0.031), bank);
      s.crop = crop;
      alb = mix(alb, crop, farm);
      wet *= farm;
      bare = mix(bare, 0.35, farm);
    }

    alb = mix(alb, treeC, forest);
    alb = mix(alb, rockC, rock);
    alb = mix(alb, vec3(0.235, 0.200, 0.145), shore * mix(0.70, 0.12, smoothstep(30.0, 1500.0, px)));
    alb *= 1.0 + 0.55 * n1.y + 0.45 * n2.x + 0.55 * n3.x;
    alb = mix(alb, vec3(0.72, 0.76, 0.81), snow);

    // Relief at each scale; plains stay nearly level
    float rough = 0.10 + 0.90 * hill;
    vec2 bump = n0.zw * 0.10 * farW * rough + n1.zw * 0.34 * rough + n2.zw * 0.36 * rough + n3.zw * (0.20 * rough + 0.12 * forest) * (1.0 - farm);
    bump *= 1.0 + 1.1 * smoothstep(180.0, 800.0, relief) + 0.9 * farW * hill;

    if (px < 40.0) {
      bump += n4.zw * (0.10 + 0.65 * forest + 0.35 * rock) * (1.0 - wet);
      alb *= 1.0 + n4.x * (0.45 + 1.15 * forest) * (1.0 - wet);
      bare = clamp(bare + 0.9 * n4.y * (1.0 - snow) * (1.0 - forest), 0.0, 1.0);
      alb = mix(alb, alb * vec3(1.16, 1.0, 0.82), clamp(n4.y * 1.6, 0.0, 1.0) * (1.0 - snow));

      // Close ground: plants over soil and stones, mean-preserving so the base colour stays put
      if (px < 2.5 && loc.close < 0.99) {
        vec4 c1 = lkLayer(uCover, LK_MC1, pF, n4.xy * 0.25, gx, gy);
        vec4 c2 = lkLayer(uCover, LK_MC2, pF, n4.yx * 0.15, gx, gy);
        float hard = max(rock, max(shore, snow));
        float cover = c1.x + 0.8 * c2.x;
        float open = smoothstep(0.10, -0.22, cover + 0.55 * (0.5 - bare)) * (1.0 - snow);
        open = max(open, hard) * (1.0 - wet);
        float nearW = (1.0 - smoothstep(0.02, 1.2, px)) * (1.0 - loc.close);
        vec3 ground = mix(soil * 0.85, alb, max(hard, 0.35 + 0.3 * farm));
        float stones = 0.0;
        if (uHasPbr > 0.5 && open > 0.01) {
          int id = rock > 0.5 ? ${L.rock} : shore > 0.5 ? ${L.sand} : ${L.dirt};
          vec4 g = textureGrad(tA, vec3(LK_MS * pF + c2.xy * 0.15, float(id)), LK_MS * gx, LK_MS * gy);
          vec3 gl = pow(g.rgb, vec3(2.2));
          ground *= mix(vec3(1.0), gl / vec3(0.36, 0.29, 0.21), 0.8 - 0.5 * snow);
          stones = g.a - 0.5;
        }
        vec3 plants = alb * (1.0 + 2.6 * c1.x + 1.5 * c2.x);
        plants *= mix(vec3(1.0), c1.y > 0.0 ? vec3(1.40, 1.18, 0.92) : vec3(0.76, 0.98, 0.72), min(1.0, abs(c1.y) * 2.2) * (1.0 - wet));
        vec3 detail = mix(plants, ground * (0.92 + 0.6 * stones), open);
        alb = mix(alb, max(detail, vec3(0.004)), nearW * (1.0 - 0.85 * wet));
        bump += (c1.zw * 0.55 + c2.zw * 0.35) * nearW * (1.0 - 0.6 * open) * (1.0 - wet);
      }
    }


    s.alb = alb; s.bump = lkUnpick(bump); s.wet = wet; s.farm = farm; s.forest = forest; s.grass = grass;
  }

  if (water > 0.0) {
    // 4b. Water: absorption by depth, silt near shore, calm waves and a broad low sun glint
    float depth = max(-h, 0.0);
    float silt = exp(-depth / 14.0), shelf = exp(-depth / 160.0);
    vec3 body = mix(vec3(0.0050, 0.020, 0.046), vec3(0.012, 0.050, 0.064), shelf);
    body = mix(body, vec3(0.075, 0.088, 0.062), silt * (0.45 + 0.5 * n2.y));
    body = mix(body, vec3(0.040, 0.056, 0.044), loc.hw * loc.hw * 0.6 * smoothstep(-300.0, 100.0, shoreD)); // sheltered river water
    body = mix(body, vec3(0.022, 0.055, 0.075), riv.x * 0.9);
    body *= 1.0 + 0.35 * n0.y + 0.30 * n1.y + 0.25 * n2.y * shelf;
    vec2 wb = vec2(0.0);
    if (px < 60.0) {
      vec4 w1 = lkLayer(uNoise, LK_MW1, pF, n3.xy * 0.1 + vec2(uTime * 0.012, uTime * 0.007), gx, gy);
      vec4 w2 = lkLayer(uNoise, LK_MW2, pF, w1.yx * 0.08 - vec2(uTime * 0.05, -uTime * 0.03), gx, gy);
      wb = w1.zw * 0.09 + w2.zw * 0.11;
      body *= 1.0 + 0.25 * w1.x;
    }

    s.body = body; s.wave = lkUnpick(wb);
  }
  return s;
}

vec3 lkBump(vec3 N, vec3 slope, vec3 dir) { return normalize(N - (slope - dir * dot(slope, dir))); }

/* Sun, sky and water light for the whole planet; linear, before the air. */
vec3 lkShade(LkSurf s, vec3 dir, vec3 V, vec3 L, float dist) {
  float sunUp = dot(dir, L), day = smoothstep(-0.12, 0.25, sunUp);
  vec3 sunCol = vec3(2.75, 2.58, 2.30) * smoothstep(-0.03, 0.12, sunUp);
  vec3 skyAmb = mix(vec3(0.150, 0.190, 0.280), vec3(0.30, 0.37, 0.46), day); // moonlight keeps the night side legible
  vec3 col = vec3(0.0);
  if (s.water < 1.0) {
    vec3 N = lkBump(s.Ng, s.bump, dir);
    col = s.alb * (sunCol * max(dot(N, L), 0.0) + skyAmb * (0.75 + 0.25 * dot(N, dir)));
    if (s.wet > 0.0) {
      float fr = 0.03 + 0.97 * pow(1.0 - max(dot(dir, V), 0.0), 5.0);
      col = mix(col, lkSky(dot(reflect(-V, dir), dir), day), s.wet * min(0.7, fr + 0.03));
    }
  }
  if (s.water > 0.0) {
    vec3 N = lkBump(dir, s.wave, dir);
    float nv = max(dot(N, V), 0.02);
    vec3 H = normalize(L + V);
    float nh = max(dot(N, H), 0.001), c2h = nh * nh;
    float s2 = mix(0.012, 0.050, smoothstep(20.0, 20000.0, dist)); // unresolved waves widen the glint
    float D = exp(-(1.0 - c2h) / (c2h * s2)) / (3.14159 * s2 * c2h * c2h);
    float F = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
    float glint = min(D * F / (4.0 * nv), 0.07) * mix(1.0, 0.18, smoothstep(2.0e3, 6.0e4, dist)); // only a faint sheen from high up
    float fr = 0.02 + 0.70 * pow(1.0 - nv, 5.0);
    vec3 sea = s.body * (sunCol * max(dot(N, L), 0.0) + skyAmb) * 1.15;
    sea = mix(sea, lkSky(max(dot(reflect(-V, N), dir), 0.0), day), fr * (1.0 - 0.7 * s.farW)) + sunCol * glint;
    col = mix(col, sea, s.water);
  }
  return col + vec3(1.0, 0.62, 0.28) * s.lamps * s.lamps * (1.0 - day) * 0.55; // sparse lamps where people still live
}

/* Fair-weather cumulus seen from above, with the shadow each one drops on the ground beside it.
 * x: cloud cover, y: shadow, z: sunlit side of the billows. Only above the cloud base. */
vec3 lkClouds(vec3 dir, vec3 L, float px) {
  float above = smoothstep(7.0e3, 2.6e4, uCamAlt), orbit = smoothstep(6.0e5, 4.0e6, uCamAlt);
  if (above <= 0.0) return vec3(0.0);
  vec3 T = L - dir * dot(L, dir);
  vec2 gx = lkPick(dFdx(dir * LK_RE)), gy = lkPick(dFdy(dir * LK_RE)), p = lkPick(dir * LK_RE), sh = lkPick(T) * 2600.0, drift = vec2(uTime * 9.0, uTime * 4.0);
  const mat2 A = mat2(1.13e-5, 5.1e-6, -5.1e-6, 1.13e-5), B = mat2(4.7e-5, -2.9e-5, 2.9e-5, 4.7e-5), C = mat2(1.9e-4, 1.3e-4, -1.3e-4, 1.9e-4);
  // banks of many small puffs: the large pattern says where, two finer ones give the billows
  float bank = textureGrad(uNoise, LK_M0 * p + 0.31, LK_M0 * gx, LK_M0 * gy).y - 0.5;
  float where = textureGrad(uNoise, A * (p + drift), A * gx, A * gy).y - 0.5 + 0.8 * bank;
  vec2 q = p + drift, r = q + sh;
  float b0 = textureGrad(uNoise, B * q, B * gx, B * gy).y - 0.5, b1 = textureGrad(uNoise, B * r, B * gx, B * gy).y - 0.5;
  float d0 = textureGrad(uNoise, C * q, C * gx, C * gy).y - 0.5, d1 = textureGrad(uNoise, C * r, C * gx, C * gy).y - 0.5;
  float c0 = where + 0.9 * b0 + 0.45 * d0, c1 = where + 0.9 * b1 + 0.45 * d1, body = smoothstep(0.25, 0.62, c0);
  return vec3(mix(body * 0.52, 0.09, orbit), smoothstep(0.25, 0.62, c1) * 0.26 * (1.0 - orbit), clamp(0.80 + 0.9 * (c0 - c1) + 0.20 * body, 0.55, 1.05)) * vec3(above, above, 1.0);
}
vec3 lkCloudOver(vec3 col, vec3 dir, vec3 L, float px) {
  vec3 c = lkClouds(dir, L, px);
  float day = smoothstep(-0.10, 0.30, dot(dir, L));
  return mix(col * (1.0 - c.y * day), vec3(0.60, 0.63, 0.67) * c.z * (0.03 + 0.97 * day), c.x);
}

/* One atmosphere for every height: optical depth of the view ray through an 8 km exponential air layer. */
vec3 lkAtmos(vec3 col, vec3 dir, vec3 V, vec3 L, float dist, float h) {
  const float HA = 8000.0;
  float sunUp = dot(dir, L), day = smoothstep(-0.12, 0.25, sunUp) * mix(0.50, 1.0, smoothstep(0.1, 0.9, sunUp)), mu = max(dot(V, dir), 0.0);
  float air = min(dist, HA * (1.0 - exp(-max(uCamAlt, 0.0) / HA)) / (mu + 0.04)) * exp(-min(max(h, 0.0), 9000.0) / HA * 0.7);
  vec3 trans = exp(-air * (vec3(2.6e-6, 5.4e-6, 1.12e-5) + vec3(1.3e-5) * uWeatherHaze));
  return col * trans + vec3(0.40, 0.50, 0.62) * (0.05 + 0.95 * day) * (1.0 - trans);
}
`;
}

export const LOOK_GLSL = buildLookGlsl(DEFAULT_PBR_LAYERS);
