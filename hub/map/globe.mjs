/* EUS/hub/map/globe.mjs — Unified Real Earth Engine behind the swappable `globe` interface.
 *
 * Interface:
 *   { mount(el, opts), setCamera(rig), project(lng, lat, alt), pick(x, y),
 *     setMarkers(list), setLines(list), setAreas(list), resize(), destroy(),
 *     scene, camera, addObject(obj, place), removeObject(obj), setEnv(env), render(),
 *     place(lng, lat, alt), elevationAt(lng, lat), posVec3(lng, lat, altM), needsRender() }
 *
 * Powered by createEarthEngine (exact proven planet.html pipeline: camera-at-origin Float64 ECEF RTC,
 * PlanetLOD, PlanetDEM + TerrainSynth, unified Planet Surface Material, sky dome, atmosphere halo,
 * and 3-layer natural Earth ground PBR). Zero painted sphere, zero game dependencies. */

import {
  R_EARTH, tangentFrame, lngLatAltToECEF, ecefToLngLatAlt,
  v3Add, v3Scale, v3Norm, v3Dot,
} from './engine/planet-math.mjs';
import { createEarthEngine, makeDefaultSunDir, predictFlyECEF } from './engine/earth-engine.mjs';

const R_EARTH_M = R_EARTH;
const GLOBE_R = 100;
const SCALE = GLOBE_R / R_EARTH_M;
const D = Math.PI / 180;

export function dirOfLngLat(lng, lat) {
  const c = Math.cos(lat * D);
  return [c * Math.cos(lng * D), Math.sin(lat * D), -c * Math.sin(lng * D)];
}

export function lngLatOfDir(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  const ny = Math.max(-1, Math.min(1, y / l));
  return {
    lng: Math.atan2(-z / l, x / l) / D,
    lat: Math.asin(ny) / D,
  };
}

export function createGlobe(THREE, opts = {}) {
  let hostEl = null;
  let engine = null;
  let width = 640, height = 400;
  let webgl = false;
  let destroyed = false;
  let envRef = opts.env || null;
  let curRig = null;
  let fixedSunLocked = false;
  let ground = null;        // pictures laid on the terrain (ground.mjs)
  /** The planet, then the pictures on it with a depth of their own; what people put on the map is drawn with the last one. */
  function finish() {
    const on = !!(ground && ground.on), home = on ? ground.scene : engine.scene;
    if (markerGroup && markerGroup.parent !== home) home.add(areaGroup, lineGroup, markerGroup, placedGroup, userGroup);
    engine.render();
    if (!on) return;
    ground.frame(engine.camera, engine.camECEF, height);
    const r = engine.renderer, was = r.autoClear;
    r.autoClear = false; r.clearDepth(); r.render(ground.scene, engine.camera); r.autoClear = was;
  }
  let unsubUpdate = null;

  let markerGroup = null, lineGroup = null, areaGroup = null;
  let userGroup = null, placedGroup = null;
  let raycaster = null;

  let markers = [], lines = [], areas = [];
  let markerEntries = [];   // { mesh, origin: Float64[3], dir: Float64[3], marker }
  let lineEntries = [];     // { obj, anchor: Float64[3] }
  let areaEntries = [];     // { obj, anchor: Float64[3] }
  let placedEntries = [];   // { obj, lng, lat, alt, orient, origin: Float64[3] }

  function posVec3(lng, lat, altM = 0) {
    const d = dirOfLngLat(lng, lat);
    const r = (R_EARTH_M + (Number(altM) || 0)) * SCALE;
    return [d[0] * r, d[1] * r, d[2] * r];
  }

  function elevationAt(lng, lat) {
    if (engine) return Math.max(0, engine.elevFn(lng, lat, false));
    if (envRef && typeof envRef.at === 'function') return Math.max(0, envRef.at(lng, lat).elev);
    return 0;
  }

  function place(lng, lat, alt = 0) {
    const elev = elevationAt(lng, lat);
    const f = tangentFrame(lng, lat);
    const ecef = lngLatAltToECEF(lng, lat, elev + (Number(alt) || 0));
    const matrix4 = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(f.east[0], f.east[1], f.east[2]),
      new THREE.Vector3(f.up[0], f.up[1], f.up[2]),
      new THREE.Vector3(f.south[0], f.south[1], f.south[2]),
    );
    return { lng, lat, alt: Number(alt) || 0, elev, ecef, east: f.east, up: f.up, south: f.south, matrix4 };
  }

  function clearGroup(g) {
    if (!g) return;
    while (g.children.length) {
      const c = g.children[0];
      g.remove(c);
      if (c.geometry) c.geometry.dispose();
      if (c.material) {
        if (Array.isArray(c.material)) c.material.forEach((m) => m.dispose());
        else c.material.dispose();
      }
    }
  }

  const rimMat = new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, depthWrite: false });
  function rebuildMarkers() {
    markerEntries = [];
    if (!markerGroup) return;
    clearGroup(markerGroup);
    const geo = new THREE.SphereGeometry(1, 14, 10);
    for (const m of markers) {
      if (!m || !Number.isFinite(Number(m.lat)) || !Number.isFinite(Number(m.lng))) continue;
      const lng = Number(m.lng), lat = Number(m.lat);
      const lift = m.alt != null ? Number(m.alt) : 0;
      const origin = lngLatAltToECEF(lng, lat, elevationAt(lng, lat) + lift);
      const col = new THREE.Color(m.colour || m.color || '#ff6b4a');
      const mat = new THREE.MeshBasicMaterial({ color: col, depthTest: false, depthWrite: false });
      const mesh = new THREE.Mesh(geo.clone(), mat), rim = new THREE.Mesh(mesh.geometry, rimMat);
      rim.scale.setScalar(1.35); rim.renderOrder = 9; rim.frustumCulled = false; mesh.add(rim);
      mesh.frustumCulled = false;
      mesh.renderOrder = 10;
      mesh.userData.marker = m;
      markerGroup.add(mesh);
      markerEntries.push({ mesh, origin, dir: v3Norm(origin), marker: m });
    }
    geo.dispose();
    syncOverlaysRTC();
  }

  /** A way as a strip of constant width on the screen (WebGL lines are one pixel thin). */
  function strip(rel, colour, px) {
    const n = rel.length / 3 - 1, a = new Float32Array(n * 12), b = new Float32Array(n * 12), s = new Float32Array(n * 8), idx = [];
    for (let i = 0, k = 0; i < n; i++) {
      for (let c = 0; c < 4; c++, k++) { for (let j = 0; j < 3; j++) { a[k * 3 + j] = rel[i * 3 + j]; b[k * 3 + j] = rel[i * 3 + 3 + j]; } s[k * 2] = c & 1 ? 1 : -1; s[k * 2 + 1] = c >> 1; }
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); g.setAttribute('to', new THREE.BufferAttribute(b, 3)); g.setAttribute('s', new THREE.BufferAttribute(s, 2)); g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      transparent: true, side: THREE.DoubleSide, depthWrite: false, uniforms: { c: { value: new THREE.Color(colour) }, px: { value: px }, v: { value: new THREE.Vector2(width, height) } },
      vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 to; attribute vec2 s; uniform vec2 v; uniform float px; varying float e; void main(){ vec4 a=projectionMatrix*modelViewMatrix*vec4(position,1.), b=projectionMatrix*modelViewMatrix*vec4(to,1.); const float n=.3; if(a.w<n&&b.w<n){gl_Position=vec4(2.,2.,2.,1.);return;} if(a.w<n)a=mix(a,b,(n-a.w)/(b.w-a.w)); else if(b.w<n)b=mix(b,a,(n-b.w)/(a.w-b.w)); vec2 d=(b.xy/b.w-a.xy/a.w)*v; d=length(d)<1e-4?vec2(1.,0.):normalize(d); vec4 p=s.y<.5?a:b; vec2 o=(vec2(-d.y,d.x)*s.x+d*(s.y*2.-1.)*.6)*(px+1.5); p.xy+=o/v*p.w; e=s.x; gl_Position=p;
#include <logdepthbuf_vertex>
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
vFragDepth*=.996;
#endif
#ifdef USE_LOGDEPTHBUF
vFragDepth*=.996;
#endif
}`,
      fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 c; uniform float px; varying float e;
void main(){
#include <logdepthbuf_fragment>
float w=abs(e)*(px+1.5); gl_FragColor=vec4(mix(c,vec3(1.),smoothstep(px*.68,px*.78,w)),1.-smoothstep(px,px+1.5,w)); 
#include <colorspace_fragment>
}`,
    });
    return Object.assign(new THREE.Mesh(g, m), { onBeforeRender() { m.uniforms.v.value.set(width, height); } });
  }

  function rebuildLines() {
    lineEntries = [];
    if (!lineGroup) return;
    clearGroup(lineGroup);
    for (const ln of lines) {
      const pts = Array.isArray(ln && ln.points) ? ln.points : (Array.isArray(ln) ? ln : []);
      if (pts.length < 2) continue;
      const ecefs = [];
      for (const p of pts) {
        const lng = Number(p.lng ?? p[0]), lat = Number(p.lat ?? p[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const lift = Math.max(4, (Number(p.alt) || 0));
        ecefs.push(lngLatAltToECEF(lng, lat, elevationAt(lng, lat) + lift));
      }
      if (ecefs.length < 2) continue;
      const anchor = ecefs[0];
      const rel = new Float32Array(ecefs.length * 3);
      for (let i = 0; i < ecefs.length; i++) {
        rel[i * 3] = ecefs[i][0] - anchor[0];
        rel[i * 3 + 1] = ecefs[i][1] - anchor[1];
        rel[i * 3 + 2] = ecefs[i][2] - anchor[2];
      }
      const obj = strip(rel, ln.colour || ln.color || '#1a73e8', Number(ln.width) || 5);
      obj.frustumCulled = false;
      obj.renderOrder = 8;
      lineGroup.add(obj);
      lineEntries.push({ obj, anchor });
    }
    syncOverlaysRTC();
  }

  function rebuildAreas() {
    areaEntries = [];
    if (!areaGroup) return;
    clearGroup(areaGroup);
    for (const ar of areas) {
      const pts = Array.isArray(ar && ar.points) ? ar.points : (Array.isArray(ar) ? ar : []);
      if (pts.length < 3) continue;
      const ecefs = [];
      for (const p of pts) {
        const lng = Number(p.lng ?? p[0]), lat = Number(p.lat ?? p[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        ecefs.push(lngLatAltToECEF(lng, lat, elevationAt(lng, lat) + 6));
      }
      if (ecefs.length < 3) continue;
      // Close ring
      ecefs.push(ecefs[0]);
      const anchor = ecefs[0];
      const rel = new Float32Array(ecefs.length * 3);
      for (let i = 0; i < ecefs.length; i++) {
        rel[i * 3] = ecefs[i][0] - anchor[0];
        rel[i * 3 + 1] = ecefs[i][1] - anchor[1];
        rel[i * 3 + 2] = ecefs[i][2] - anchor[2];
      }
      const obj = strip(rel, ar.colour || ar.color || '#ffd166', 3.5);
      obj.frustumCulled = false;
      obj.renderOrder = 9;
      areaGroup.add(obj);
      areaEntries.push({ obj, anchor });
    }
    syncOverlaysRTC();
  }

  function refreshPlacedOrigins() {
    for (const p of placedEntries) {
      p.origin = lngLatAltToECEF(p.lng, p.lat, elevationAt(p.lng, p.lat) + p.alt);
    }
  }

  function syncOverlaysRTC() {
    if (!engine) return;
    const c = engine.camECEF;
    const cDir = engine.camDir;
    const rCam = Math.hypot(c[0], c[1], c[2]) || (R_EARTH_M + 1);
    const cosHorizon = Math.min(1, R_EARTH_M / Math.max(rCam, R_EARTH_M + 1)) - 0.02;
    const fovRad = (engine.camera.fov * Math.PI) / 180;
    const pxScale = (2 * Math.tan(fovRad * 0.5)) / Math.max(1, height);

    if (userGroup) {
      userGroup.position.set(-c[0], -c[1], -c[2]);
    }
    for (const m of markerEntries) {
      const vis = v3Dot(m.dir, cDir) >= cosHorizon;
      m.mesh.visible = vis;
      if (!vis) continue;
      const dx = m.origin[0] - c[0], dy = m.origin[1] - c[1], dz = m.origin[2] - c[2];
      const dist = Math.hypot(dx, dy, dz);
      const rad = Math.max(1.5, dist * pxScale * 7.0);
      m.mesh.position.set(dx, dy, dz);
      m.mesh.scale.setScalar(rad);
    }
    for (const ln of lineEntries) {
      ln.obj.position.set(ln.anchor[0] - c[0], ln.anchor[1] - c[1], ln.anchor[2] - c[2]);
    }
    for (const ar of areaEntries) {
      ar.obj.position.set(ar.anchor[0] - c[0], ar.anchor[1] - c[1], ar.anchor[2] - c[2]);
    }
    for (const p of placedEntries) {
      p.obj.position.set(p.origin[0] - c[0], p.origin[1] - c[1], p.origin[2] - c[2]);
    }
  }

  function mount(el, mOpts = {}) {
    hostEl = el;
    width = Math.max(1, el.clientWidth || mOpts.width || 640);
    height = Math.max(1, el.clientHeight || mOpts.height || 400);
    const fov = mOpts.fov || 58;

    try {
      engine = createEarthEngine({
        container: el,
        fov,
        fastStart: mOpts.fastStart !== false,
        skipBiota: true,
        autoHydrate: mOpts.autoHydrate !== false,
        eraMaskUrl: null,
        pbrSize: mOpts.pbrSize || 512,
        weatherHaze: mOpts.weatherHaze ?? 0.15,
        surfaceOverlay: mOpts.surfaceOverlay || null,
        weatherModifier: mOpts.weatherModifier || null,
        sites: mOpts.sites || null,
        onRebase: mOpts.onRebase || null,
      });
      webgl = true;

      markerGroup = new THREE.Group();
      lineGroup = new THREE.Group();
      areaGroup = new THREE.Group();
      placedGroup = new THREE.Group();
      // Legacy GLOBE_R=100 group for callers using posVec3() + addObject(obj)
      userGroup = new THREE.Group();
      userGroup.scale.setScalar(1 / SCALE);
      userGroup.frustumCulled = false;

      engine.scene.add(lineGroup, areaGroup, markerGroup, placedGroup, userGroup);
      raycaster = new THREE.Raycaster();

      unsubUpdate = engine.onUpdate(() => {
        if (destroyed) return;
        if (markers.length) rebuildMarkers();
        if (lines.length) rebuildLines();
        if (areas.length) rebuildAreas();
        if (placedEntries.length) refreshPlacedOrigins();
        if (curRig) setCamera(curRig);
        else { syncOverlaysRTC(); render(); }
      });

      if (envRef) engine.setEnv(envRef);
    } catch {
      webgl = false;
      engine = null;
    }

    if (markers.length) rebuildMarkers();
    if (lines.length) rebuildLines();
    if (areas.length) rebuildAreas();
    return api;
  }

  function setEnv(env) {
    envRef = env;
    if (engine && env) engine.setEnv(env);
    if (markers.length) rebuildMarkers();
    if (lines.length) rebuildLines();
    if (areas.length) rebuildAreas();
    if (placedEntries.length) refreshPlacedOrigins();
  }

  function setSunDir(dir, lock = true) {
    fixedSunLocked = !!lock;
    if (engine && dir) engine.setSunDir(dir);
  }

  function setCamera(rig, camOpts = {}) {
    curRig = rig;
    if (!rig || !engine || destroyed) return;
    if (!fixedSunLocked) {
      const f = tangentFrame(rig.lng, rig.lat);
      const s = v3Norm(v3Add(v3Add(v3Scale(f.up, 0.78), f.east, 0.42), f.south, 0.46));
      engine.setSunDir(s);
    }
    engine.setCameraFromRig(rig, {
      sync: !!camOpts.sync,
      budgetMs: camOpts.budgetMs ?? 1.8,
      maxBuild: camOpts.maxBuild ?? 2,
      predictECEF: camOpts.predictECEF !== undefined ? camOpts.predictECEF : predictFlyECEF(rig),
    });
    syncOverlaysRTC();
    finish();
  }

  function setCameraECEF(posECEF, targetECEF, upVec, camOpts = {}) {
    if (!engine || destroyed) return;
    engine.setCameraLookAt(posECEF, targetECEF, upVec, {
      sync: camOpts.sync !== false,
      budgetMs: camOpts.budgetMs ?? Infinity,
      maxBuild: camOpts.maxBuild ?? 999,
      timeSec: camOpts.timeSec ?? 0,
    });
    syncOverlaysRTC();
    finish();
  }

  function render() {
    if (!engine || destroyed) return;
    syncOverlaysRTC();
    finish();
  }

  function project(lng, lat, altM = null) {
    if (engine) {
      const res = engine.project(lng, lat, altM);
      return { x: res.x, y: res.y, visible: res.visible, z: res.ndcY, dist: res.dist };
    }
    if (!curRig) return { x: -9999, y: -9999, visible: false };
    const p = curRig.pose();
    const d = dirOfLngLat(lng, lat);
    const r = R_EARTH_M + (altM != null ? altM : elevationAt(lng, lat));
    const v = [d[0] * r - p.eye[0], d[1] * r - p.eye[1], d[2] * r - p.eye[2]];
    const cz = v[0] * p.look[0] + v[1] * p.look[1] + v[2] * p.look[2];
    if (cz <= 0) return { x: -9999, y: -9999, visible: false };
    const cx = v[0] * p.right[0] + v[1] * p.right[1] + v[2] * p.right[2];
    const cy = v[0] * p.up[0] + v[1] * p.up[1] + v[2] * p.up[2];
    const k = Math.tan((curRig.fov * D) / 2);
    const aspect = width / Math.max(1, height);
    const nx = cx / (cz * k * aspect);
    const ny = cy / (cz * k);
    return { x: (nx * 0.5 + 0.5) * width, y: (0.5 - ny * 0.5) * height, visible: Math.abs(nx) <= 1.2 && Math.abs(ny) <= 1.2 };
  }

  function pick(x, y) {
    if (!curRig) return null;
    const nx = (x / Math.max(1, width)) * 2 - 1;
    const ny = 1 - (y / Math.max(1, height)) * 2;
    if (webgl && engine && raycaster && markerGroup && markerGroup.children.length) {
      raycaster.setFromCamera(new THREE.Vector2(nx, ny), engine.camera);
      const hits = raycaster.intersectObjects(markerGroup.children, false);
      if (hits.length && hits[0].object.userData.marker) {
        const m = hits[0].object.userData.marker;
        return { kind: 'marker', marker: m, lat: Number(m.lat), lng: Number(m.lng), alt: elevationAt(Number(m.lng), Number(m.lat)) };
      }
    }
    const g = curRig.hit(nx, ny);
    if (!g) return null;
    const pos = lngLatOfDir(g[0], g[1], g[2]);
    const elev = Math.round(elevationAt(pos.lng, pos.lat));
    return { kind: 'ground', lat: +pos.lat.toFixed(5), lng: +pos.lng.toFixed(5), alt: elev };
  }

  function setMarkers(list) {
    markers = Array.isArray(list) ? list.slice(0, 500) : [];
    rebuildMarkers();
    render();
  }

  function setLines(list) {
    lines = Array.isArray(list) ? list.slice(0, 200) : [];
    rebuildLines();
    render();
  }

  function setAreas(list) {
    areas = Array.isArray(list) ? list.slice(0, 100) : [];
    rebuildAreas();
    render();
  }

  function resize() {
    if (!hostEl || destroyed) return;
    width = Math.max(1, hostEl.clientWidth || 320);
    height = Math.max(1, hostEl.clientHeight || 240);
    if (engine) engine.resize(width, height);
    if (curRig) setCamera(curRig);
    else render();
  }

  function addObject(obj, placeSpec = null) {
    if (!obj || !engine) return false;
    if (placeSpec && Number.isFinite(Number(placeSpec.lng)) && Number.isFinite(Number(placeSpec.lat))) {
      const lng = Number(placeSpec.lng), lat = Number(placeSpec.lat), alt = Number(placeSpec.alt) || 0;
      const info = place(lng, lat, alt);
      if (placeSpec.orient !== false) obj.quaternion.setFromRotationMatrix(info.matrix4);
      obj.frustumCulled = false;
      placedGroup.add(obj);
      placedEntries.push({ obj, lng, lat, alt, orient: placeSpec.orient !== false, origin: info.ecef });
      syncOverlaysRTC();
      render();
      return true;
    }
    if (userGroup) {
      obj.frustumCulled = false;
      userGroup.add(obj);
      syncOverlaysRTC();
      render();
      return true;
    }
    return false;
  }

  function removeObject(obj) {
    if (!obj) return false;
    const idx = placedEntries.findIndex((p) => p.obj === obj);
    if (idx >= 0) {
      placedGroup.remove(obj);
      placedEntries.splice(idx, 1);
      render();
      return true;
    }
    if (userGroup) {
      userGroup.remove(obj);
      render();
      return true;
    }
    return false;
  }

  function needsRender() {
    return !!(engine && (engine.needsRender() || (ground && ground.dirty)));
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (unsubUpdate) { unsubUpdate(); unsubUpdate = null; }
    clearGroup(markerGroup);
    clearGroup(lineGroup);
    clearGroup(areaGroup);
    markerEntries = [];
    lineEntries = [];
    areaEntries = [];
    placedEntries = [];
    if (engine) { engine.destroy(); engine = null; }
  }

  const api = {
    GLOBE_R, SCALE, R_EARTH_M,
    mount, setCamera, setCameraECEF, setSunDir, project, pick,
    setMarkers, setLines, setAreas, resize, destroy,
    setEnv, render, addObject, removeObject, posVec3, place, elevationAt, needsRender,
    get ground() { return ground; }, set ground(g) { ground = g; },
    get engine() { return engine; },
    get ready() { return engine ? engine.ready : Promise.resolve(false); },
    get hydrated() { return engine ? engine.hydrated : Promise.resolve(false); },
    get scene() { return engine ? engine.scene : null; },
    get camera() { return engine ? engine.camera : null; },
    get canvas() { return engine ? engine.canvas : null; },
    get webgl() { return webgl; },
    get size() { return { width, height }; },
  };
  return api;
}
