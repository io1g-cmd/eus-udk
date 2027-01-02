/* tools/planet-material.mjs — Single Unified Planet Material, Atmosphere, Sky, Underground & Towers.
 *
 * Design guarantees (Requirement 1, 2, 6):
 *   - ONE surface material fed by the same elevation/climate maps (planet-look.mjs) at ALL scales.
 *   - Ground cover is chosen from climate, height, slope and settlement; tileable zero-mean noise layers at
 *     several unrelated scales add detail and average out through mipmaps -> zooming NEVER swaps the material.
 *   - At most 10 texture reads per pixel (7 beyond a few hundred metres, 8 on water).
 *   - Uses Three.js logarithmic depth buffer chunks so 2 m foreground ground AND 800 km towers
 *     1,000 km away render together with ZERO Z-fighting.
 *   - Towers, markers, and city structures live directly in planet-fixed ECEF (RTC positioned),
 *     oriented along tangentFrame(lng, lat), fading small structures by screen size, NEVER altitude mode.
 */
import * as THREE from 'three';
import { detailTextures } from './planet-look.mjs';
import { createLookUniforms, buildLookGlsl } from './planet-look-glsl.mjs';
import { R_EARTH, lngLatAltToECEF, tangentFrame } from './planet-math.mjs';

const DEFAULT_LAYERS = { dirt: 6, rock: 8, sand: 9 };

const TONEMAP = /* glsl */`
    vec3 toneOut(vec3 c) {
      c = max(c, vec3(0.0));
      c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
      return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
    }
`;

let sharedPbr = null; // ground surface arrays (from earth-pbr.mjs or host), reused by underground material
export function shareSurfaceArrays(pbrTex) { if (pbrTex) sharedPbr = pbrTex; }

/* Create the single unified Planet Surface Material. */
export function createPlanetMaterial({
  worldDay, worldNight, pbrTex, sunDir = [0.6, 0.55, 0.58],
  fastStart = false, skipBiota = false, baseUrl = '', eraMaskUrl = undefined,
  weatherHaze = 0.15, surfaceOverlay = null,
}) {
  shareSurfaceArrays(pbrTex);
  const pbrLayers = (pbrTex && pbrTex.layers) || DEFAULT_LAYERS;
  const uCamAlt = { value: 100.0 }, uCamDir = { value: new THREE.Vector3(0, 1, 0) };
  const look = createLookUniforms({
    worldDay, worldNight, fastStart, skipBiota, baseUrl, eraMaskUrl,
    camECEF: () => {
      const d = uCamDir.value, r = R_EARTH + uCamAlt.value;
      return [d.x * r, d.y * r, d.z * r];
    },
  });
  const overlayUniforms = (surfaceOverlay && surfaceOverlay.uniforms) || {};
  const overlayHeader = (surfaceOverlay && surfaceOverlay.header) || '';
  const overlayApply = (surfaceOverlay && surfaceOverlay.apply) || '';
  const uniforms = {
    uDayTex: { value: worldDay },
    uNightTex: { value: worldNight || worldDay },
    uHasNight: { value: worldNight ? 1.0 : 0.0 },
    tA: pbrTex ? pbrTex.tA : { value: null },
    tN: pbrTex ? pbrTex.tN : { value: null },
    uHasPbr: { value: pbrTex ? 1.0 : 0.0 },
    ...look.uniforms,
    uSunDir: { value: new THREE.Vector3(sunDir[0], sunDir[1], sunDir[2]).normalize() },
    uCamAlt,
    uCamDir,
    uTime: { value: 0.0 },
    uWeatherHaze: { value: weatherHaze },
    ...overlayUniforms,
  };

  const vertexShader = /* glsl */`
    attribute vec3 aPlanetDir;
    attribute float aElev;
    varying float vElev;
    varying vec3 vPlanetDir;
    varying vec3 vWorldNormal;
    varying vec3 vRtcPos;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main() {
      vPlanetDir = aPlanetDir; vElev = aElev;
      vWorldNormal = normalize(mat3(modelMatrix) * normal);
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      vRtcPos = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * mvPosition;
      #include <logdepthbuf_vertex>
    }
  `;

  const fragmentShader = /* glsl */`
    precision highp float;
    precision highp int;
    precision highp sampler2DArray;

    uniform sampler2DArray tA;
    uniform float uHasNight, uHasPbr, uCamAlt, uTime, uWeatherHaze;
    uniform vec3 uSunDir;

    varying float vElev;
    varying vec3 vPlanetDir;
    varying vec3 vWorldNormal;
    varying vec3 vRtcPos;

    #include <common>
    #include <logdepthbuf_pars_fragment>
    ${TONEMAP}

    ${buildLookGlsl(pbrLayers)}
    ${overlayHeader}

    void main() {
      #include <logdepthbuf_fragment>
      vec3 dir = normalize(vPlanetDir), L = normalize(uSunDir);
      float dist = length(vRtcPos);
      vec3 V = dist > 1e-4 ? (-vRtcPos / dist) : dir;
      LkSurf s = lkSurface(dir, vRtcPos, normalize(vWorldNormal), dist, LkLocal(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, vElev));
      ${overlayApply}
      vec3 col = lkAtmos(lkCloudOver(lkShade(s, dir, V, L, dist), dir, L, s.px), dir, V, L, dist, s.h);
      gl_FragColor = vec4(toneOut(col * 0.74), 1.0);
    }
  `;

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: THREE.FrontSide,
    depthWrite: true,
    depthTest: true,
  });
  material.userData.lookReady = look.ready; // resolves once the DEM-based maps are in place
  material.userData.disposeLook = () => { if (look.maps && typeof look.maps.dispose === 'function') look.maps.dispose(); };
  return material;
}

/* Atmosphere outer halo shell around the planet (visible smoothly from high altitude / space).
 * Brightness follows the height at which the view ray passes the surface, so there is no hard outer ring. */
export function createAtmosphereMesh(sunDir = [0.6, 0.55, 0.58], { linear = false } = {}) { // linear: the page tone-maps later
  const geo = new THREE.SphereGeometry(R_EARTH * 1.03, 64, 48);
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(sunDir[0], sunDir[1], sunDir[2]).normalize() },
    uCamAlt: { value: 100.0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: /* glsl */`
      varying vec3 vRtc;
      varying vec3 vCentre;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vRtc = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
        vCentre = modelMatrix[3].xyz - cameraPosition;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform vec3 uSunDir;
      uniform float uCamAlt;
      varying vec3 vRtc;
      varying vec3 vCentre;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float spaceW = smoothstep(12000.0, 90000.0, uCamAlt);
        if (spaceW < 0.005) discard;
        vec3 d = normalize(vRtc);
        vec3 near = d * dot(vCentre, d) - vCentre; // closest point of the ray, from the planet centre
        float hgt = max(0.0, length(near) - ${R_EARTH.toFixed(1)});
        float glow = 0.62 * exp(-hgt / 14000.0) + 0.20 * exp(-hgt / 42000.0);
        float sun = smoothstep(-0.22, 0.35, dot(normalize(near), normalize(uSunDir)));
        vec3 col = mix(vec3(0.24, 0.50, 0.95), vec3(0.62, 0.80, 1.0), exp(-hgt / 12000.0));
        float a = glow * (0.03 + 0.97 * sun) * spaceW;
        gl_FragColor = ${linear ? 'vec4(pow(col * a, vec3(2.2)) * 0.55, 1.0)' : 'vec4(col, a)'};
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

/* Unified Sky Dome centered at camera (fades smoothly from blue sky at ground to starry space). */
export function createSkyDome(sunDir = [0.6, 0.55, 0.58]) {
  const geo = new THREE.SphereGeometry(1, 40, 24);
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(sunDir[0], sunDir[1], sunDir[2]).normalize() },
    uUpDir: { value: new THREE.Vector3(0, 1, 0) },
    uCamAlt: { value: 100.0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position * 10.0, 1.0);
        gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform vec3 uSunDir;
      uniform vec3 uUpDir;
      uniform float uCamAlt;
      varying vec3 vDir;
      float hash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      void main() {
        vec3 d = normalize(vDir);
        vec3 up = normalize(uUpDir);
        vec3 L = normalize(uSunDir);
        float elev = dot(d, up);
        float sunDot = max(dot(d, L), 0.0);
        float day = smoothstep(-0.15, 0.25, dot(up, L));

        // Sky gradient vanishes exponentially above atmosphere
        float atmo = exp(-max(0.0, uCamAlt) / 22000.0);
        vec3 zenith = vec3(0.16, 0.33, 0.62) * (0.08 + 0.92 * day);
        vec3 horizon = vec3(0.66, 0.76, 0.86) * (0.08 + 0.92 * day);
        vec3 sky = mix(horizon, zenith, 1.0 - exp(-3.2 * clamp(elev, 0.0, 1.0)));
        sky += vec3(1.0, 0.93, 0.82) * (pow(sunDot, 24.0) * 0.10 + pow(sunDot, 1800.0) * 1.2) * day;

        // Starfield in space
        vec2 g = vec2(atan(d.z, d.x) * 110.0, asin(clamp(d.y, -1.0, 1.0)) * 180.0);
        float star = step(0.9968, hash(floor(g))) * (1.0 - smoothstep(0.05, 0.26, length(fract(g) - 0.5)));
        vec3 space = vec3(0.008, 0.011, 0.020) + star * pow(1.0 - atmo * day, 6.0) * vec3(0.9, 0.94, 1.0);

        vec3 col = mix(space, sky, atmo);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return { mesh, uniforms };
}

/* Underground / Cave Material: local lantern lights over trodden earth floors and bedded rock walls (+ logdepthbuf).
 * Seven texture reads: three planes at two scales plus one surface-array read on the dominant plane. */
export function createUndergroundMaterial({ linear = false, layers = null } = {}) { // linear: the page tone-maps later
  const L = layers || (sharedPbr && sharedPbr.layers) || DEFAULT_LAYERS;
  const uniforms = {
    uLightPos0: { value: new THREE.Vector3(0, 0, 0) }, // headlamp (at camera origin)
    uLightPos1: { value: new THREE.Vector3(0, 0, 0) }, // warm lantern L1
    uLightPos2: { value: new THREE.Vector3(0, 0, 0) }, // warm lantern L2
    uLightPos3: { value: new THREE.Vector3(0, 0, 0) }, // warm lantern L3
    uSunDir: { value: new THREE.Vector3(0.6, 0.55, 0.58).normalize() },
    uUp: { value: new THREE.Vector3(0, 1, 0) },        // local vertical, set per mesh below
    uNoise: { value: detailTextures().noise },
    tA: { get value() { return sharedPbr ? sharedPbr.tA.value : null; } },
    uHasPbr: { get value() { return sharedPbr ? 1.0 : 0.0; } },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute vec3 color;
      varying vec3 vColor;
      varying vec3 vNormalW;
      varying vec3 vRtcPos;
      varying vec3 vLocalPos;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vRtcPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vLocalPos = position;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */`
      precision highp float;
      precision highp sampler2DArray;
      uniform vec3 uLightPos0;
      uniform vec3 uLightPos1;
      uniform vec3 uLightPos2;
      uniform vec3 uLightPos3;
      uniform vec3 uUp;
      uniform sampler2D uNoise;
      uniform sampler2DArray tA;
      uniform float uHasPbr;
      varying vec3 vColor;
      varying vec3 vNormalW;
      varying vec3 vRtcPos;
      varying vec3 vLocalPos;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      ${TONEMAP}

      vec3 pointLight(vec3 lp, vec3 col, float range, vec3 P, vec3 N) {
        vec3 d = lp - P;
        float dist = length(d);
        vec3 L = d / max(dist, 0.001);
        float att = 1.0 / (1.0 + (dist * dist) / (range * range) * 4.0);
        float ndl = max(dot(N, L), 0.0) * 0.92 + 0.08;
        return col * att * ndl;
      }

      // Triplanar noise in the local east/up/north frame: x height, y variation; grad receives the slope
      vec2 tri(vec3 p, vec3 w, float s, out vec3 grad) {
        vec4 a = texture(uNoise, p.zy * s) - 0.5;
        vec4 b = texture(uNoise, p.xz * s + 0.37) - 0.5;
        vec4 c = texture(uNoise, p.xy * s + 0.71) - 0.5;
        grad = 2.0 * (w.x * vec3(0.0, a.w, a.z) + w.y * vec3(b.z, 0.0, b.w) + w.z * vec3(c.zw, 0.0));
        return w.x * a.xy + w.y * b.xy + w.z * c.xy;
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 Ng = normalize(vNormalW);
        if (dot(Ng, vRtcPos) > 0.0) Ng = -Ng;

        // Local frame with y along the vertical, so beds lie level whatever the place on the planet
        vec3 U = normalize(uUp);
        vec3 E = normalize(cross(abs(U.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), U));
        vec3 S = cross(E, U);
        mat3 toLocal = transpose(mat3(E, U, S));
        vec3 p = toLocal * vLocalPos, n = toLocal * Ng;
        vec3 w = pow(abs(n), vec3(4.0));
        w /= w.x + w.y + w.z;

        vec3 g1, g2;
        vec2 big = tri(p, w, 0.061, g1);                    // 16 m tile
        vec2 fine = tri(p, w, 0.29, g2);  // 3.4 m tile
        float fold = 0.45 * sin(p.x * 0.31 + 0.8 * sin(p.z * 0.23)) + 0.35 * sin(p.z * 0.37 + 1.3);

        float floorW = smoothstep(0.45, 0.80, n.y + 0.35 * big.x), roofW = smoothstep(0.55, 0.85, -n.y);
        float mean = dot(vColor, vec3(0.333));
        float built = smoothstep(0.46, 0.54, mean);          // pillars and lined walls are lighter in the mesh colours

        // Beds of uneven thickness, gently folded, each with its own tone and a dark parting line
        float bed = p.y * 1.7 + fold + 0.45 * big.x + 0.10 * fine.x;
        float k = floor(bed), f = bed - k;
        float r0 = fract(sin(k * 12.9898) * 43758.5453), r1 = fract(sin((k + 1.0) * 12.9898) * 43758.5453);
        float tone = mix(r0, r1, smoothstep(0.80, 1.0, f));
        float aa = fwidth(bed);
        float parting = smoothstep(0.10 + aa, 0.0, abs(f - 0.90)) * (1.0 - smoothstep(0.3, 1.0, aa)) * (1.0 - roofW);
        tone = mix(tone, 0.45 + 0.5 * fine.y, roofW);   // a roof follows one bed: hewn stone, no contour lines
        vec3 rock = mix(vec3(0.125, 0.104, 0.081), vec3(0.205, 0.170, 0.128), tone);
        rock = mix(rock, vec3(0.180, 0.118, 0.078), smoothstep(0.55, 0.95, r1) * 0.45 * (1.0 - roofW));      // iron-stained beds
        rock *= (1.0 + 0.8 * fine.x + 0.6 * big.y) * (1.0 - 0.50 * parting);

        vec3 earth = vec3(0.140, 0.108, 0.076) * (1.0 + 0.7 * big.y + 0.35 * fine.y);
        vec3 lined = vColor * vec3(0.44, 0.40, 0.35) * (1.0 + 0.5 * fine.x + 0.5 * big.x);   // rammed earth and rubble lining
        lined *= 0.86 + 0.14 * smoothstep(0.0, 0.12, abs(fract(p.y * 2.2 + 0.25 * fine.x) - 0.5));

        vec3 alb = mix(mix(rock, lined, built * 0.75), earth, floorW);
        if (uHasPbr > 0.5) {
          vec2 q = w.y > 0.5 ? p.xz : w.x > w.z ? p.zy : p.xy;
          vec2 dq = max(abs(dFdx(p)), abs(dFdy(p))).xz;
          float lod = log2(max(1e-4, max(max(dq.x, dq.y), fwidth(p.y))) * 0.36 * 512.0);     // explicit: q jumps between planes
          vec4 t = textureLod(tA, vec3(q * 0.36, floorW > 0.5 ? ${L.dirt}.0 : ${L.rock}.0), max(lod, 0.0));
          alb *= mix(vec3(1.0), pow(t.rgb, vec3(2.2)) / vec3(0.34, 0.30, 0.24), 0.65);
        }

        // Rough walls, trodden floors
        vec3 gl = g1 * mix(mix(0.45, 0.10, floorW), 0.12, roofW) + g2 * mix(mix(0.45, 0.14, floorW), 0.30, roofW);
        gl.y -= parting * 0.35 * (1.0 - floorW);
        gl -= n * dot(gl, n);
        vec3 N = normalize(E * (n.x - gl.x) + U * (n.y - gl.y) + S * (n.z - gl.z));

        vec3 lit = vec3(0.10, 0.105, 0.115);
        lit += pointLight(uLightPos0, vec3(1.15, 1.10, 1.00), 11.0, vRtcPos, N);
        lit += pointLight(uLightPos1, vec3(2.60, 1.95, 1.25), 11.0, vRtcPos, N);
        lit += pointLight(uLightPos2, vec3(2.30, 1.75, 1.20), 11.0, vRtcPos, N);
        lit += pointLight(uLightPos3, vec3(2.50, 1.85, 1.20), 12.0, vRtcPos, N);
        vec3 c = max(alb, vec3(0.006)) * lit;
        gl_FragColor = vec4(${linear ? 'c * 0.80' : 'toneOut(c)'}, 1.0);
      }
    `,
  });

  // The local vertical comes from the mesh: a dug region stores its anchor, a tunnel runs along its own axis.
  mat.onBeforeRender = (renderer, scene, camera, geometry, object) => {
    const a = object.userData.up || object.userData.anchorECEF, up = uniforms.uUp.value;
    if (a) up.set(a[0], a[1], a[2]);
    else {
      const pos = geometry.attributes.position, last = pos.count - 1;
      up.set(pos.getX(0) - pos.getX(last), pos.getY(0) - pos.getY(last), pos.getZ(0) - pos.getZ(last));
    }
    if (up.lengthSq() > 0) up.normalize(); else up.set(0, 1, 0);
    mat.uniformsNeedUpdate = true;
  };
  return { mat, uniforms };
}

/* Build a real planet-anchored vertical tower at (lng, lat, baseElevM) with given heightM and baseRadiusM.
 * Oriented strictly along tangentFrame(lng, lat) (+Y = radial up).
 * Uses standard MeshStandardMaterial / custom ShaderMaterial with logdepthbuf so it renders cleanly
 * both from 2 m on the ground AND from 10,000 km in space! */
export function buildPlanetTower({ lng, lat, baseElevM = 0, heightM = 20000, radiusM = 1200, color = 0xffb84d, label = 'Tower' }) {
  const group = new THREE.Group();
  const origin = lngLatAltToECEF(lng, lat, baseElevM);
  const frame = tangentFrame(lng, lat);

  // Align local +X=east, +Y=up, +Z=south
  const basisMat = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(...frame.east),
    new THREE.Vector3(...frame.up),
    new THREE.Vector3(...frame.south)
  );
  group.quaternion.setFromRotationMatrix(basisMat);

  // Tapered main spire with horizontal tier rings so height & curvature occlusion are visually unmistakable
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  const shaftGeo = new THREE.CylinderGeometry(radiusM * 0.35, radiusM, heightM, 16, 1);
  shaftGeo.translate(0, heightM * 0.5, 0);
  const shaft = new THREE.Mesh(shaftGeo, mat);
  shaft.frustumCulled = false;
  group.add(shaft);

  // Contrasting beacon bands every 20% height + bright top beacon
  const bandMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const topMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  for (let k = 1; k <= 4; k++) {
    const frac = k / 5;
    const rBand = radiusM * (1 - 0.65 * frac) * 1.25;
    const bandGeo = new THREE.CylinderGeometry(rBand, rBand, heightM * 0.025, 16);
    bandGeo.translate(0, heightM * frac, 0);
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.frustumCulled = false;
    group.add(band);
  }
  const capGeo = new THREE.SphereGeometry(radiusM * 0.85, 14, 10);
  capGeo.translate(0, heightM, 0);
  const cap = new THREE.Mesh(capGeo, topMat);
  cap.frustumCulled = false;
  group.add(cap);

  return {
    group,
    origin,
    lng,
    lat,
    baseElevM,
    heightM,
    radiusM,
    worldSizeM: Math.max(heightM, radiusM * 2),
    label,
    updateRTC(camECEF) {
      group.position.set(origin[0] - camECEF[0], origin[1] - camECEF[1], origin[2] - camECEF[2]);
    },
  };
}

/* Build a high-contrast surface marker at (lng, lat, baseElevM) whose screen-projected center is
 * verifiable to < 2 px at EVERY altitude from 2 m to 10,000 km.
 * Note: small physical structures fade by screen size; the verification beacon scales its dot size
 * cleanly OR uses a known ECEF world point so pixel projection matches analytical expectation. */
export function buildSurfaceMarker({ lng, lat, baseElevM = 0, color = 0x00ffff, minWorldRadiusM = 0.02 }) {
  const origin = lngLatAltToECEF(lng, lat, baseElevM);
  const geo = new THREE.SphereGeometry(1, 16, 12);
  const mat = new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 50;

  return {
    mesh,
    origin,
    lng,
    lat,
    baseElevM,
    updateRTC(camECEF, fovDeg = 55, screenH = 720, constantPx = 7) {
      const dx = origin[0] - camECEF[0];
      const dy = origin[1] - camECEF[1];
      const dz = origin[2] - camECEF[2];
      mesh.position.set(dx, dy, dz);
      const dist = Math.hypot(dx, dy, dz);
      const tanHalf = Math.tan((fovDeg * Math.PI / 180) / 2);
      const rPx = (constantPx / Math.max(1, screenH)) * (2 * dist * tanHalf);
      const r = Math.max(minWorldRadiusM, rPx);
      mesh.scale.setScalar(r);
    },
  };
}
