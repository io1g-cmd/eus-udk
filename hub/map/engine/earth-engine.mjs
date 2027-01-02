/* parts/earth-view/earth-engine.mjs — Standalone Unified Earth Engine (space to street, zero game dependencies).
 *
 * Proven visual pipeline shared by planet.html, EUS/hub/map, and host programs:
 *   - Camera-at-origin Float64 ECEF RTC rendering (logarithmicDepthBuffer, NoToneMapping -> zero jitter at 2 m or 10,000 km).
 *   - Single unified Planet Surface Material (createPlanetMaterial: DEM + climate + biomes + vector coasts/rivers + clouds + atmosphere).
 *   - Sky dome + analytical outer atmosphere halo + 3-layer natural Earth ground PBR (earth-pbr.mjs: dirt, rock, sand).
 *   - Non-blocking time-budgeted PlanetLOD with rig.fly landing prediction (predictFlyECEF) + fastStart progressive hydration.
 *   - DrawOrigin rigid re-basing helper & host extension hooks: surfaceOverlay, weatherModifier, sites, onRebase, editStore.
 */
import * as THREE from 'three';
import {
  R_EARTH, tangentFrame, lngLatAltToECEF, ecefToLngLatAlt, geodesicDistance, projectedScreenPx,
  v3Add, v3Scale, v3Norm, v3Dot,
} from './planet-math.mjs';
import { PlanetDEM, LOCAL_LNG0, LOCAL_LAT0, loadWorldTextures } from './planet-dem.mjs';
import { PlanetLOD, createAnchorFrameTransform } from './planet-lod.mjs';
import { createPlanetMaterial, createAtmosphereMesh, createSkyDome } from './planet-material.mjs';
import { refreshPlanetMaps, refreshGlobeWater } from './planet-look.mjs';
import { bakeEarthSurfaces } from './earth-pbr.mjs';
import { loadEnv, getEnv } from './env-plain.mjs';

export const REBASE_ALT_M = 60000;   // re-base drawing origin below 60 km
export const REBASE_DIST_M = 12000;  // re-base when focus moves > 12 km from current origin

export function makeDefaultSunDir(lng = LOCAL_LNG0, lat = LOCAL_LAT0) {
  const f = tangentFrame(lng, lat);
  // 52 deg solar elevation from SE so shadows/relief read cleanly across all altitudes
  return v3Norm(v3Add(v3Add(v3Scale(f.up, 0.78), f.east, 0.42), f.south, 0.46));
}

export function makeOriginState(lng, lat) {
  const clampedLat = Math.max(-89.2, Math.min(89.2, lat));
  const normLng = ((lng + 180) % 360 + 360) % 360 - 180;
  const tangent = tangentFrame(normLng, clampedLat);
  const ecef = lngLatAltToECEF(normLng, clampedLat, 0);
  const frame = createAnchorFrameTransform(ecef, tangent.east, tangent.up, tangent.south);
  const latR = clampedLat * Math.PI / 180;
  const mppLat = 111132.92 - 559.82 * Math.cos(2 * latR);
  const mppLng = Math.max(800, 111412.84 * Math.cos(latR));
  return { lng: normLng, lat: clampedLat, tangent, ecef, frame, mppLng, mppLat };
}

/* Tracks the active local tangent drawing frame and rigidly updates every registered anchored Three.js group. */
export class DrawOrigin {
  constructor(lng, lat) {
    this.state = makeOriginState(lng, lat);
    this._anchored = new Set();
    this._listeners = new Set();
  }
  get lng() { return this.state.lng; }
  get lat() { return this.state.lat; }
  get frame() { return this.state.frame; }
  get ecef() { return this.state.ecef; }
  get tangent() { return this.state.tangent; }
  get mppLng() { return this.state.mppLng; }
  get mppLat() { return this.state.mppLat; }

  onRebase(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }

  registerAnchored(obj, anchorFrame, { maxDistM = Infinity } = {}) {
    const rec = { obj, anchorFrame, maxDistM };
    this._anchored.add(rec);
    this._applyPose(rec);
    return () => this._anchored.delete(rec);
  }

  _applyPose(rec) {
    const p = this.state.frame.poseFrom(rec.anchorFrame);
    rec.obj.position.set(p.pos[0], p.pos[1], p.pos[2]);
    rec.obj.quaternion.copy(p.quat);
    rec.obj.updateMatrixWorld(true);
  }

  worldToLngLat(x, z, y = 0) {
    const e = this.state.frame.worldToEcef([x, y, z]);
    return ecefToLngLatAlt(e[0], e[1], e[2]);
  }

  lngLatToWorld(lng, lat, alt = 0) {
    return this.state.frame.ecefToWorld(lngLatAltToECEF(lng, lat, alt));
  }

  rebase(lng, lat) {
    this.state = makeOriginState(lng, lat);
    for (const rec of this._anchored) this._applyPose(rec);
    for (const fn of this._listeners) fn(this.state);
    return this.state;
  }

  maybeRebase(focusLng, focusLat, distM, force = false) {
    const thresh = force ? REBASE_ALT_M * 1.15 : REBASE_ALT_M;
    if (distM > thresh) return false;
    const d = geodesicDistance(this.state.lng, this.state.lat, focusLng, focusLat);
    if (!force && d < REBASE_DIST_M) return false;
    if (force && d < 50) return false;
    this.rebase(focusLng, focusLat);
    return true;
  }
}

/* Predict the Float64 ECEF landing position from rig.fly so PlanetLOD prebuilds patches before arrival. */
export function predictFlyECEF(rig) {
  if (!rig || !rig.fly) return null;
  const f = rig.fly;
  const c = Math.cos(f.arc), s = Math.sin(f.arc), k = f.k, v = f.from;
  const d = (k[0] * v[0] + k[1] * v[1] + k[2] * v[2]) * (1 - c);
  const destDir = [
    v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d,
    v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d,
    v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d,
  ];
  const destDist = Math.exp(f.lg(1));
  const destR = R_EARTH + Math.max(0, destDist);
  return [destDir[0] * destR, destDir[1] * destR, destDir[2] * destR];
}

/* Screen-size city markers anchored in ECEF (rigidly transformed on re-base; smooth screen-size fade, zero pop). */
export async function loadPlaceMarkers({ scene, drawOrigin, renderer, lowpower = false, url = 'data/cities.json' }) {
  try {
    const j = await (await fetch(url)).json();
    const anchorFrame = drawOrigin.frame;
    const pos = new Float32Array(j.cities.length * 3);
    const size = lowpower ? 2.2 : 2.6;
    j.cities.forEach((c, i) => pos.set(anchorFrame.ecefToWorld(lngLatAltToECEF(c.lng, c.lat, 9000)), i * 3));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const uAlpha = { value: 0.0 };
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uSize: { value: size }, uAlpha },
      vertexShader: 'uniform float uSize; void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_PointSize=uSize; }',
      fragmentShader: 'uniform float uAlpha; void main(){ float a=smoothstep(.5,.25,length(gl_PointCoord-.5))*.85*uAlpha; if(a<.005) discard; gl_FragColor=vec4(.80,.50,.20,a); }',
    });
    const pts = new THREE.Points(geo, mat);
    pts.visible = false;
    pts.frustumCulled = false;
    pts.onBeforeRender = () => { mat.uniforms.uSize.value = size * renderer.getPixelRatio(); mat.uniformsNeedUpdate = true; };
    scene.add(pts);
    drawOrigin.registerAnchored(pts, anchorFrame);
    return {
      points: pts,
      data: j,
      updateFade(altM, fovDeg, screenH) {
        const px = projectedScreenPx(18000, Math.max(1, altM), fovDeg, screenH);
        const a = 1 - THREE.MathUtils.smoothstep(px, 14, 64);
        uAlpha.value = a;
        pts.visible = a > 0.01;
      },
      update(camDistM, enabled = true) {
        const a = enabled ? Math.max(0, Math.min(1, (camDistM - 600000) / 1600000)) : 0;
        uAlpha.value = a;
        pts.visible = a > 0.01;
      },
      dispose() { scene.remove(pts); geo.dispose(); mat.dispose(); },
    };
  } catch {
    return { points: null, data: null, updateFade() {}, update() {}, dispose() {} };
  }
}

/* Empty neutral surface overlay (for bare Earth / ocean / standalone map with no host site overlay). */
export function createEmptySurfaceOverlay() {
  const zeroTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  zeroTex.needsUpdate = true;
  const zeroHgt = new THREE.DataTexture(new Uint16Array(1), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
  zeroHgt.needsUpdate = true;
  return {
    tCity: { value: zeroTex },
    tLand: { value: zeroTex },
    tHgt: { value: zeroHgt },
    uCityE: { value: 0 },
    uLandE: { value: 0 },
    uHgt: { value: new THREE.Vector4(0, 0, 1, 1) },
    uSurvey: { value: new THREE.Vector3(0, 0, 0.12) },
  };
}

/* Create the single proven camera-at-origin Float64 ECEF Earth engine.
 * Used directly by planet.html AND EUS/hub/map/globe.mjs so both render the exact same Earth. */
export function createEarthEngine(opts = {}) {
  const {
    canvas: userCanvas = null,
    container = null,
    fov = 55,
    pixelRatio = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1),
    sunDir: initialSunDir = null,
    baseUrl = '',
    fastStart = false,
    skipBiota = false,
    autoHydrate = true,
    eraMaskUrl = null,
    pbrSize = 512,
    pbrTex: userPbrTex = null,
    editStore = null,
    patchSeg = 16,
    minDepth = 3,
    maxDepth = 20,
    splitRatio = 1.45,
    maxCache = 380,
    weatherHaze = 0.15,
    surfaceOverlay = null,
    weatherModifier = null,
    sites = null,
    onRebase = null,
    initialLng = LOCAL_LNG0,
    initialLat = LOCAL_LAT0,
    loadCities = false,
  } = opts;

  let canvas = userCanvas;
  let ownsCanvas = false;
  if (!canvas && container && typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;';
    container.appendChild(canvas);
    ownsCanvas = true;
  }

  let width = Math.max(1, (container ? container.clientWidth : (canvas && canvas.clientWidth) || (typeof window !== 'undefined' ? window.innerWidth : 800)) || 800);
  let height = Math.max(1, (container ? container.clientHeight : (canvas && canvas.clientHeight) || (typeof window !== 'undefined' ? window.innerHeight : 600)) || 600);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    logarithmicDepthBuffer: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(fov, width / height, 0.2, 5e7);
  camera.position.set(0, 0, 0);

  let sunDir = initialSunDir ? v3Norm(initialSunDir) : makeDefaultSunDir(initialLng, initialLat);
  const ownsPbr = !userPbrTex;
  const pbrTex = userPbrTex || bakeEarthSurfaces(renderer, pbrSize);

  const dem = new PlanetDEM();
  const elevFn = (lng, lat, raw = false) => dem.elevationAt(lng, lat, raw);

  // Synchronous 1x1 placeholder textures (planet-look.mjs fills uLookA/uLookB from env-plain.mjs)
  const dummyDay = new THREE.DataTexture(new Uint8Array([30, 60, 120, 255]), 1, 1, THREE.RGBAFormat);
  dummyDay.needsUpdate = true;
  const dummyNight = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  dummyNight.needsUpdate = true;

  const planetMat = createPlanetMaterial({
    worldDay: dummyDay,
    worldNight: dummyNight,
    pbrTex,
    sunDir,
    fastStart,
    skipBiota,
    baseUrl,
    eraMaskUrl,
    weatherHaze,
    surfaceOverlay,
  });

  const sky = createSkyDome(sunDir);
  scene.add(sky.mesh);

  const atmo = createAtmosphereMesh(sunDir);
  scene.add(atmo.mesh);

  const lod = new PlanetLOD({
    elevFn,
    material: planetMat,
    editStore,
    patchSeg,
    minDepth,
    maxDepth,
    splitRatio,
    maxCache,
  });
  lod.prewarmBase(2);
  scene.add(lod.group);

  const drawOrigin = new DrawOrigin(initialLng, initialLat);
  if (typeof onRebase === 'function') drawOrigin.onRebase(onRebase);

  let destroyed = false;
  let dirty = true;
  let camECEF = lngLatAltToECEF(initialLng, initialLat, 1e7);
  let camAlt = 1e7;
  let camDir = v3Norm(camECEF);
  let lastStats = { active: 0, built: 0, pending: 0, maxDepth: 0 };
  const _rel = new THREE.Vector3();
  const _look = new THREE.Vector3();
  const _v3 = new THREE.Vector3();

  // Kick off global DEM + look maps immediately in parallel (never blocks mount!)
  let demLoaded = false;
  let lookLoaded = false;
  let fullHydrated = false;
  const readyListeners = new Set();

  const notifyUpdate = () => {
    dirty = true;
    for (const fn of readyListeners) {
      try { fn(); } catch {}
    }
  };

  const demP = dem.loadGlobal(baseUrl, { fastStart, skipBiota, eraMaskUrl }).then(async () => {
    if (destroyed) return dem;
    demLoaded = true;
    if (loadCities) await dem.loadCities(baseUrl).catch(() => {});
    const env = getEnv();
    if (env) refreshPlanetMaps(env);
    lod.invalidateAll();
    notifyUpdate();
    return dem;
  }).catch((e) => { console.error('[map] terrain failed to load:', e); return dem; });

  const lookP = Promise.resolve(planetMat.userData.lookReady).then((ok) => {
    if (destroyed) return false;
    lookLoaded = !!ok;
    notifyUpdate();
    return lookLoaded;
  }).catch(() => false);

  const ready = Promise.all([demP, lookP]).then(() => {
    if (destroyed) return false;
    notifyUpdate();
    return true;
  });

  // Deferred full-resolution DEM/relief/river/settlement hydration when fastStart is enabled
  const hydrated = ready.then(async () => {
    if (destroyed) return false;
    const env = getEnv() || await loadEnv({ baseUrl, fastStart }).catch(() => null);
    if (!env || destroyed) return false;
    if (autoHydrate && typeof env.hydrateDeferred === 'function' && env._deferred && !env._deferred.hydrated) {
      await env.hydrateDeferred().catch(() => null);
      if (destroyed) return false;
      refreshGlobeWater(env);
      dem.refreshGlobal(env);
      refreshPlanetMaps(env);
      lod.invalidateAll();
      notifyUpdate();
    }
    fullHydrated = true;
    notifyUpdate();
    return true;
  });

  let curHaze = weatherHaze;
  function setSunDir(dir) {
    sunDir = v3Norm(dir);
    planetMat.uniforms.uSunDir.value.set(sunDir[0], sunDir[1], sunDir[2]);
    sky.uniforms.uSunDir.value.set(sunDir[0], sunDir[1], sunDir[2]);
    atmo.uniforms.uSunDir.value.set(sunDir[0], sunDir[1], sunDir[2]);
    dirty = true;
  }

  function setWeatherHaze(v) {
    curHaze = Number.isFinite(v) ? v : weatherHaze;
    planetMat.uniforms.uWeatherHaze.value = curHaze;
    dirty = true;
  }

  function applySunAndEnv(timeSec = 0) {
    const lla = ecefToLngLatAlt(camECEF[0], camECEF[1], camECEF[2]);
    camAlt = Math.max(0, lla.alt);
    camDir = v3Norm(camECEF);

    let haze = curHaze;
    let tVal = timeSec;
    if (typeof weatherModifier === 'function') {
      const mod = weatherModifier({ camECEF, camAlt, camDir, lla, timeSec });
      if (mod) {
        if (typeof mod.haze === 'number') haze = mod.haze;
        if (typeof mod.time === 'number') tVal = mod.time;
        if (mod.sunDir) setSunDir(mod.sunDir);
      }
    }

    planetMat.uniforms.uCamAlt.value = camAlt;
    planetMat.uniforms.uCamDir.value.set(camDir[0], camDir[1], camDir[2]);
    planetMat.uniforms.uTime.value = tVal;
    planetMat.uniforms.uWeatherHaze.value = haze;

    sky.uniforms.uCamAlt.value = camAlt;
    sky.uniforms.uUpDir.value.set(camDir[0], camDir[1], camDir[2]);

    atmo.uniforms.uCamAlt.value = camAlt;
    atmo.mesh.position.set(-camECEF[0], -camECEF[1], -camECEF[2]);
  }

  function setCameraLookAt(posECEF, targetECEF, upVec, updateOpts = {}) {
    if (destroyed) return lastStats;
    camECEF = [posECEF[0], posECEF[1], posECEF[2]];
    const u = v3Norm(upVec);
    _look.set(targetECEF[0] - camECEF[0], targetECEF[1] - camECEF[1], targetECEF[2] - camECEF[2]);
    camera.position.set(0, 0, 0);
    camera.up.set(u[0], u[1], u[2]);
    camera.lookAt(_look);
    camera.updateMatrixWorld(true);

    applySunAndEnv(updateOpts.timeSec ?? 0);

    if (updateOpts.focusLng != null && updateOpts.focusLat != null && updateOpts.focusDistM != null) {
      drawOrigin.maybeRebase(updateOpts.focusLng, updateOpts.focusLat, updateOpts.focusDistM, !!updateOpts.forceRebase);
    }

    const sync = !!updateOpts.sync;
    lastStats = lod.update(camECEF, camera, {
      budgetMs: sync ? Infinity : (updateOpts.budgetMs ?? 1.8),
      predictECEF: updateOpts.predictECEF || null,
      maxBuild: sync ? 999 : (updateOpts.maxBuild ?? 2),
    });

    if (sites && typeof sites.update === 'function') {
      sites.update(camECEF, camAlt, updateOpts.focusLng ?? drawOrigin.lng, updateOpts.focusLat ?? drawOrigin.lat);
    }
    dirty = false;
    return lastStats;
  }

  function setCameraFromRig(rig, updateOpts = {}) {
    if (!rig || destroyed) return lastStats;
    rig.aspect = width / Math.max(1, height);
    if (rig.fov && Math.abs(camera.fov - rig.fov) > 1e-4) {
      camera.fov = rig.fov;
      camera.updateProjectionMatrix();
    }
    const p = rig.pose();
    const predictECEF = updateOpts.predictECEF !== undefined ? updateOpts.predictECEF : predictFlyECEF(rig);
    return setCameraLookAt(p.eye, p.target, p.up, {
      ...updateOpts,
      predictECEF,
      focusLng: rig.lng,
      focusLat: rig.lat,
      focusDistM: rig.dist,
    });
  }

  function project(lng, lat, altM = null) {
    const h = altM != null ? altM : elevFn(lng, lat, false);
    const p = lngLatAltToECEF(lng, lat, h);
    const pDir = v3Norm(p);
    // Horizon cull: point behind the geometric limb from camera
    const rCam = Math.hypot(camECEF[0], camECEF[1], camECEF[2]) || (R_EARTH + 1);
    const cosHorizon = Math.min(1, (R_EARTH + Math.max(0, h)) / Math.max(rCam, R_EARTH + 1));
    const dotDir = v3Dot(pDir, camDir);
    _rel.set(p[0] - camECEF[0], p[1] - camECEF[1], p[2] - camECEF[2]);
    const dist = _rel.length();
    _v3.copy(_rel).applyMatrix4(camera.matrixWorldInverse);
    const inFront = _v3.z < 0;
    _rel.project(camera);
    const visible = inFront && dotDir >= cosHorizon - 0.015 && _rel.z <= 1;
    return {
      x: (_rel.x * 0.5 + 0.5) * width,
      y: (-_rel.y * 0.5 + 0.5) * height,
      ndcX: _rel.x,
      ndcY: _rel.y,
      inFront,
      visible,
      dist,
    };
  }

  function render() {
    if (destroyed) return;
    renderer.render(scene, camera);
  }

  function resize(w, h) {
    if (destroyed) return;
    const nw = Math.max(1, Math.round(w ?? (container ? container.clientWidth : width)));
    const nh = Math.max(1, Math.round(h ?? (container ? container.clientHeight : height)));
    if (nw === width && nh === height) return;
    width = nw;
    height = nh;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    dirty = true;
  }

  function setEnv(env) {
    if (!env || destroyed) return;
    dem.refreshGlobal(env);
    refreshPlanetMaps(env);
    lod.invalidateAll();
    notifyUpdate();
  }

  function needsRender() {
    return !destroyed && (dirty || (lastStats && lastStats.pending > 0));
  }

  function onUpdate(fn) {
    readyListeners.add(fn);
    return () => readyListeners.delete(fn);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    readyListeners.clear();
    if (planetMat.userData && typeof planetMat.userData.disposeLook === 'function') {
      planetMat.userData.disposeLook();
    }
    lod.dispose?.();
    planetMat.dispose();
    sky.mesh.geometry.dispose();
    sky.mesh.material.dispose();
    atmo.mesh.geometry.dispose();
    atmo.mesh.material.dispose();
    dummyDay.dispose();
    dummyNight.dispose();
    if (ownsPbr && pbrTex && typeof pbrTex.dispose === 'function') pbrTex.dispose();
    try { renderer.dispose(); } catch {}
    if (ownsCanvas && canvas && canvas.parentNode) canvas.remove();
  }

  return {
    renderer, scene, camera, canvas,
    dem, lod, mat: planetMat, sky, atmo, pbrTex, elevFn, drawOrigin,
    ready, hydrated,
    get sunDir() { return sunDir; },
    get camECEF() { return camECEF; },
    get camAlt() { return camAlt; },
    get camDir() { return camDir; },
    get stats() { return lastStats; },
    get width() { return width; },
    get height() { return height; },
    get demLoaded() { return demLoaded; },
    get lookLoaded() { return lookLoaded; },
    get fullHydrated() { return fullHydrated; },
    setSunDir,
    setWeatherHaze,
    setCameraLookAt,
    setCameraFromRig,
    project,
    render,
    resize,
    setEnv,
    needsRender,
    onUpdate,
    destroy,
  };
}
