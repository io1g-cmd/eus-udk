/* tools/planet-lod.mjs — Single Unified Cube-Sphere Quadtree LOD + Exact-Plane Underground Mesher.
 *
 * Geometry guarantees:
 *   - ONE planet-fixed mesh system from 2 m eye height to 12,000+ km whole-Earth view.
 *   - ZERO second globe, ZERO altitude-dependent bend (uCurv), ZERO cross-fade.
 *   - Relative-To-Center (RTC) Float64 patch origins: vertex positions are Float32 offsets from
 *     each patch's Float64 anchor. Supports BOTH:
 *       (a) Camera-at-origin ECEF mode (planet.html): mesh.position = origin_f64 - camECEF_f64
 *       (b) Anchor-Tangent World mode (world.html): optional `frameTransform` maps ECEF into the
 *           local tangent frame (planet center at (0, -R_EARTH, 0)) with exact Float64 RTC
 *           `onBeforeRender` modelViewMatrix translation -> ZERO Float32 jitter anywhere on Earth
 *           while keeping all local shaders/shadows/controls/architect tools 100% compatible!
 *   - Exact-Plane Non-Uniform Coordinate-Grid CSG Underground Mesher: box rooms, floors, ceilings,
 *     walls, and pillars snap to EXACT edit planes with unshared flat face normals -> ZERO floor
 *     sag and razor-sharp 90-degree corners, while curved capsule shafts & ellipsoids carve cleanly.
 */
import * as THREE from 'three';
import {
  R_EARTH, MM_PER_M, EDIT_KIND, EDIT_SHAPE, normalizeToQ30, toInt,
  unitDirToLngLat, v3Dot, v3Len, v3Norm, v3Add, v3Sub, v3Scale, v3Cross,
} from './planet-math.mjs';

/* 6 cube faces with strictly right-handed outward basis: cross(right, up) = center. */
const FACES = [
  { c: [ 1,  0,  0], r: [ 0,  0, -1], u: [ 0,  1,  0] }, // 0: +X
  { c: [-1,  0,  0], r: [ 0,  0,  1], u: [ 0,  1,  0] }, // 1: -X
  { c: [ 0,  1,  0], r: [ 1,  0,  0], u: [ 0,  0, -1] }, // 2: +Y (North)
  { c: [ 0, -1,  0], r: [ 1,  0,  0], u: [ 0,  0,  1] }, // 3: -Y (South)
  { c: [ 0,  0,  1], r: [ 1,  0,  0], u: [ 0,  1,  0] }, // 4: +Z
  { c: [ 0,  0, -1], r: [-1,  0,  0], u: [ 0,  1,  0] }, // 5: -Z
];

const PI_4 = Math.PI * 0.25;

export function cubeUVToUnitDir(faceIdx, u, v) {
  const f = FACES[faceIdx];
  const tu = Math.tan(u * PI_4);
  const tv = Math.tan(v * PI_4);
  const x = f.c[0] + f.r[0] * tu + f.u[0] * tv;
  const y = f.c[1] + f.r[1] * tu + f.u[1] * tv;
  const z = f.c[2] + f.r[2] * tu + f.u[2] * tv;
  const inv = 1 / Math.hypot(x, y, z);
  return [x * inv, y * inv, z * inv];
}

/* Create a rigid Float64 isometry mapping ECEF -> Local Tangent World (anchor at (0,0,0),
 * planet center at (0, -R_EARTH, 0), +X=east, +Y=up, +Z=south). */
export function createAnchorFrameTransform(anchorECEF, east, up, south) {
  const E = east, U = up, S = south, O = anchorECEF;
  const rotM4 = new THREE.Matrix4().set(
    E[0], E[1], E[2], 0,
    U[0], U[1], U[2], 0,
    S[0], S[1], S[2], 0,
    0, 0, 0, 1
  );
  const quat = new THREE.Quaternion().setFromRotationMatrix(rotM4);
  const invQuat = quat.clone().invert();
  return {
    anchorECEF: O.slice(),
    east: E.slice(),
    up: U.slice(),
    south: S.slice(),
    rotM4,
    quat,
    invQuat,
    ecefToWorld(p) {
      const dx = p[0] - O[0], dy = p[1] - O[1], dz = p[2] - O[2];
      return [
        dx * E[0] + dy * E[1] + dz * E[2],
        dx * U[0] + dy * U[1] + dz * U[2],
        dx * S[0] + dy * S[1] + dz * S[2],
      ];
    },
    vecEcefToWorld(v) {
      return [
        v[0] * E[0] + v[1] * E[1] + v[2] * E[2],
        v[0] * U[0] + v[1] * U[1] + v[2] * U[2],
        v[0] * S[0] + v[1] * S[1] + v[2] * S[2],
      ];
    },
    worldToEcef(w) {
      return [
        O[0] + w[0] * E[0] + w[1] * U[0] + w[2] * S[0],
        O[1] + w[0] * E[1] + w[1] * U[1] + w[2] * S[1],
        O[2] + w[0] * E[2] + w[1] * U[2] + w[2] * S[2],
      ];
    },
    poseFrom(otherFT) {
      return {
        pos: this.ecefToWorld(otherFT.anchorECEF),
        quat: quat.clone().multiply(otherFT.invQuat),
      };
    },
  };
}

export class PlanetLOD {
  constructor({
    elevFn, material, editStore = null,
    frameTransform = null, // null -> camera-origin ECEF RTC; set -> Anchor-Tangent world with Float64 RTC hook
    patchSeg = 16, minDepth = 3, maxDepth = 20, splitRatio = 1.45, maxCache = 380,
    receiveShadow = false,
    roundHole = null, // (world point) -> true where the material itself cuts a round opening per pixel
  } = {}) {
    this.roundHole = roundHole;
    this.elevFn = elevFn;
    this.material = material;
    this.editStore = editStore;
    this.frameTransform = frameTransform;
    this.patchSeg = patchSeg;
    this.minDepth = minDepth;
    this.maxDepth = maxDepth;
    this.splitRatio = splitRatio;
    this.maxCache = maxCache;
    this.receiveShadow = receiveShadow;

    this.group = new THREE.Group();
    this.group.name = 'PlanetLOD';
    this._cache = new Map();
    this._frameId = 0;
    this._editEpoch = 0;
    this._split = new Set(); this._eye = null;
    this._lastCamPos = [0, 0, 0];

    this._frustum = new THREE.Frustum();
    this._projScreen = new THREE.Matrix4();
    this._sphere = new THREE.Sphere();
    this._lastStats = { visiblePatches: 0, tris: 0, maxDepth: 0, cacheSize: 0, builtThisFrame: 0 };
  }

  invalidateEdits(minDepth = 10) {
    this._editEpoch++;
    for (const entry of this._cache.values()) {
      if (entry.depth >= minDepth) entry.dirty = true;
    }
  }

  invalidateAll() {
    this.invalidateEdits(0);
  }

  /* Invalidate only patches near a local world (x, z) or ECEF position (fast sculpt updates). */
  invalidateNearECEF(ecefPos, radiusM = 400) {
    this._editEpoch++;
    for (const entry of this._cache.values()) {
      const dx = entry.originECEF[0] - ecefPos[0];
      const dy = entry.originECEF[1] - ecefPos[1];
      const dz = entry.originECEF[2] - ecefPos[2];
      if (Math.hypot(dx, dy, dz) <= entry.boundR + radiusM) entry.dirty = true;
    }
  }

  /* Pre-build global depth <= maxBaseDepth coarse shell so ANY point on Earth immediately has a parent patch. */
  prewarmBase(maxBaseDepth = 2) {
    for (let f = 0; f < 6; f++) {
      for (let d = 0; d <= maxBaseDepth; d++) {
        const n = 1 << d;
        for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
          const key = `${f}_${d}_${ix}_${iy}`;
          if (!this._cache.has(key)) {
            const entry = this._buildPatch(f, d, ix, iy);
            this._cache.set(key, entry);
          }
        }
      }
    }
  }

  /* Re-base the drawing frame to a new tangent origin with ZERO patch rebuilds (<0.1 ms).
   * Every patch stores ECEF offsets relative to originECEF; updating mesh position + quaternion
   * preserves exact Float64 RTC precision everywhere on Earth. */
  setFrameTransform(newFT) {
    this.frameTransform = newFT;
    if (!newFT) return;
    for (const entry of this._cache.values()) {
      const o = newFT.ecefToWorld(entry.originECEF);
      entry.origin[0] = o[0]; entry.origin[1] = o[1]; entry.origin[2] = o[2];
      entry.mesh.position.set(o[0], o[1], o[2]);
      entry.mesh.quaternion.copy(newFT.quat);
      entry.mesh.updateMatrix();
    }
  }

  _buildPatch(face, depth, ix, iy) {
    const N = this.patchSeg;
    const step = 2 / (1 << depth);
    const u0 = -1 + ix * step;
    const v0 = -1 + iy * step;
    const uC = u0 + step * 0.5;
    const vC = v0 + step * 0.5;

    const dirC = cubeUVToUnitDir(face, uC, vC);
    const llaC = unitDirToLngLat(dirC[0], dirC[1], dirC[2]);
    const hC = this.elevFn(llaC.lng, llaC.lat, false);
    const rC = R_EARTH + hC;
    const originECEF = [dirC[0] * rC, dirC[1] * rC, dirC[2] * rC];
    const ft = this.frameTransform;
    const origin = ft ? ft.ecefToWorld(originECEF) : originECEF;

    const patchArcM = (R_EARTH * Math.PI * 0.5) / (1 << depth);
    const skirtDepth = Math.max(0.6, Math.min(18000, patchArcM * 0.065));

    let checkSurfaceVoid = false;
    if (this.editStore && this.editStore.activeCount > 0 && depth >= 12) {
      const dirQ = normalizeToQ30(toInt(dirC[0] * 1e9), toInt(dirC[1] * 1e9), toInt(dirC[2] * 1e9));
      checkSurfaceVoid = this.editStore.hasEditsOnColumnQ30(dirQ);
    }

    const row = N + 1;
    const gridVerts = row * row;
    const skirtVerts = row * 4;
    const totalVerts = gridVerts + skirtVerts;

    const pos = new Float32Array(totalVerts * 3);
    const nor = new Float32Array(totalVerts * 3);
    const pdir = new Float32Array(totalVerts * 3);
    const tileUV = new Float32Array(totalVerts * 2);
    const elevAttr = new Float32Array(totalVerts);
    const isVoid = checkSurfaceVoid ? new Uint8Array(gridVerts) : null;

    const DEG2RAD = Math.PI / 180;
    const cosLatC = Math.max(0.08, Math.cos(llaC.lat * DEG2RAD));
    const uWrapOrigin = Math.floor((llaC.lng * DEG2RAD * R_EARTH * cosLatC) / 512) * 512;
    const vWrapOrigin = Math.floor((llaC.lat * DEG2RAD * R_EARTH) / 512) * 512;

    const f64X = new Float64Array(gridVerts);
    const f64Y = new Float64Array(gridVerts);
    const f64Z = new Float64Array(gridVerts);

    // Vertices and normals stay in planet-fixed ECEF offsets from originECEF; mesh.quaternion applies ft.quat!
    let maxRad2 = 0;
    for (let j = 0; j <= N; j++) {
      const vv = v0 + (j / N) * step;
      for (let i = 0; i <= N; i++) {
        const uu = u0 + (i / N) * step;
        const idx = j * row + i;
        const d = cubeUVToUnitDir(face, uu, vv);
        const lla = unitDirToLngLat(d[0], d[1], d[2]);
        const rawH = this.elevFn(lla.lng, lla.lat, true);
        const surfH = rawH > 0 ? rawH : 0;
        const r = R_EARTH + surfH;
        const ex = d[0] * r, ey = d[1] * r, ez = d[2] * r;
        f64X[idx] = ex; f64Y[idx] = ey; f64Z[idx] = ez;

        const rx = ex - originECEF[0];
        const ry = ey - originECEF[1];
        const rz = ez - originECEF[2];
        const rad2 = rx * rx + ry * ry + rz * rz;
        if (rad2 > maxRad2) maxRad2 = rad2;

        const o = idx * 3;
        pos[o] = rx; pos[o + 1] = ry; pos[o + 2] = rz;
        pdir[o] = d[0]; pdir[o + 1] = d[1]; pdir[o + 2] = d[2];
        tileUV[idx * 2] = lla.lng * DEG2RAD * R_EARTH * cosLatC - uWrapOrigin;
        tileUV[idx * 2 + 1] = lla.lat * DEG2RAD * R_EARTH - vWrapOrigin;
        elevAttr[idx] = rawH;

        if (isVoid) {
          const rProbe = R_EARTH + surfH - 0.5;
          const q = this.editStore.queryPointMm(
            toInt(d[0] * rProbe * MM_PER_M),
            toInt(d[1] * rProbe * MM_PER_M),
            toInt(d[2] * rProbe * MM_PER_M),
            toInt(r * MM_PER_M)
          );
          if (!q.solid) {
            const wp = ft ? ft.ecefToWorld([ex, ey, ez]) : [ex, ey, ez];
            isVoid[idx] = this.roundHole && this.roundHole(wp) ? 2 : 1;
          }
        }
      }
    }

    for (let j = 0; j <= N; j++) {
      const jm = j > 0 ? j - 1 : 0;
      const jp = j < N ? j + 1 : N;
      for (let i = 0; i <= N; i++) {
        const im = i > 0 ? i - 1 : 0;
        const ip = i < N ? i + 1 : N;
        const a = j * row + im, b = j * row + ip;
        const c = jm * row + i, d = jp * row + i;
        const tx = f64X[b] - f64X[a], ty = f64Y[b] - f64Y[a], tz = f64Z[b] - f64Z[a];
        const bx = f64X[d] - f64X[c], by = f64Y[d] - f64Y[c], bz = f64Z[d] - f64Z[c];
        const nx = ty * bz - tz * by;
        const ny = tz * bx - tx * bz;
        const nz = tx * by - ty * bx;
        const nl = Math.hypot(nx, ny, nz);
        const o = (j * row + i) * 3;
        if (nl > 1e-12) {
          nor[o] = nx / nl; nor[o + 1] = ny / nl; nor[o + 2] = nz / nl;
        } else {
          nor[o] = pdir[o]; nor[o + 1] = pdir[o + 1]; nor[o + 2] = pdir[o + 2];
        }
      }
    }

    const maxTris = N * N * 2 + N * 4 * 2;
    const indices = new Uint16Array(maxTris * 3);
    let ii = 0;
    const open = (a, b, c) => { const x = isVoid[a], y = isVoid[b], z = isVoid[c]; return x === 1 || y === 1 || z === 1 || (x && y && z); };
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * row + i;
        const b = a + 1;
        const d = a + row;
        const e = d + 1;
        if (!isVoid || !open(a, b, d)) {
          indices[ii++] = a; indices[ii++] = b; indices[ii++] = d;
        }
        if (!isVoid || !open(b, e, d)) {
          indices[ii++] = b; indices[ii++] = e; indices[ii++] = d;
        }
      }
    }

    let sv = gridVerts;
    const addSkirtEdge = (getBorderIdx, flip) => {
      const base = sv;
      for (let k = 0; k <= N; k++) {
        const bi = getBorderIdx(k);
        const bo = bi * 3;
        const so = sv * 3;
        pos[so] = pos[bo] - pdir[bo] * skirtDepth;
        pos[so + 1] = pos[bo + 1] - pdir[bo + 1] * skirtDepth;
        pos[so + 2] = pos[bo + 2] - pdir[bo + 2] * skirtDepth;
        nor[so] = nor[bo]; nor[so + 1] = nor[bo + 1]; nor[so + 2] = nor[bo + 2];
        pdir[so] = pdir[bo]; pdir[so + 1] = pdir[bo + 1]; pdir[so + 2] = pdir[bo + 2];
        tileUV[sv * 2] = tileUV[bi * 2]; tileUV[sv * 2 + 1] = tileUV[bi * 2 + 1];
        elevAttr[sv] = elevAttr[bi];
        sv++;
      }
      for (let k = 0; k < N; k++) {
        const a = getBorderIdx(k), b = getBorderIdx(k + 1);
        const sa = base + k, sb = base + k + 1;
        if (isVoid && (isVoid[a] || isVoid[b])) continue;
        if (!flip) {
          indices[ii++] = a; indices[ii++] = sa; indices[ii++] = b;
          indices[ii++] = b; indices[ii++] = sa; indices[ii++] = sb;
        } else {
          indices[ii++] = a; indices[ii++] = b; indices[ii++] = sa;
          indices[ii++] = b; indices[ii++] = sb; indices[ii++] = sa;
        }
      }
    };

    addSkirtEdge(k => k, false);
    addSkirtEdge(k => N * row + k, true);
    addSkirtEdge(k => k * row, true);
    addSkirtEdge(k => k * row + N, false);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('aPlanetDir', new THREE.BufferAttribute(pdir, 3));
    geo.setAttribute('aTileUV', new THREE.BufferAttribute(tileUV, 2));
    geo.setAttribute('aElev', new THREE.BufferAttribute(elevAttr, 1));
    geo.setIndex(new THREE.BufferAttribute(indices.subarray(0, ii), 1));
    const boundR = Math.sqrt(maxRad2) + skirtDepth + 10;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), boundR);

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = this.receiveShadow;
    mesh.castShadow = false;
    mesh.userData.patchOrigin = origin;
    mesh.userData.patchOriginECEF = originECEF;
    mesh.userData.patchDepth = depth;
    const entry = {
      key: `${face}_${depth}_${ix}_${iy}`,
      face, depth, ix, iy,
      origin,
      originECEF,
      dirC,
      boundR,
      patchArcM,
      tris: ii / 3,
      mesh,
      geo,
      lastUsed: this._frameId,
      dirty: false,
      editEpoch: this._editEpoch,
    };
    if (ft) {
      mesh.position.set(origin[0], origin[1], origin[2]);
      mesh.quaternion.copy(ft.quat);
      // Exact Float64 RTC modelViewMatrix translation so zero Float32 jitter occurs anywhere on Earth
      // even after arbitrary origin re-bases!
      mesh.onBeforeRender = (renderer, scene, camera) => {
        const ve = camera.matrixWorldInverse.elements;
        const cp = camera.position;
        const o = entry.origin;
        const dx = o[0] - cp.x;
        const dy = o[1] - cp.y;
        const dz = o[2] - cp.z;
        const mv = mesh.modelViewMatrix.elements;
        mv[12] = ve[0] * dx + ve[4] * dy + ve[8] * dz;
        mv[13] = ve[1] * dx + ve[5] * dy + ve[9] * dz;
        mv[14] = ve[2] * dx + ve[6] * dy + ve[10] * dz;
      };
    }
    mesh.visible = false;
    this.group.add(mesh);

    return entry;
  }

  /* Update quadtree LOD with optional per-frame time budget (ms) and landing prediction.
   *   - If frameTransform is null: camPos is Float64 ECEF, camera is at (0,0,0).
   *   - If frameTransform is set: camPos is Float64 world [x,y,z] (same as camera.position).
   *   - opts.budgetMs: max ms spent building missing patches this frame (default Infinity for sync tools/setView).
   *   - opts.predictECEF: optional predicted landing ECEF point from rig.fly to prebuild before arrival. */
  update(camPos, camera, opts = {}) {
    this._frameId++;
    const ft = this.frameTransform;
    const camECEF = ft ? ft.worldToEcef(camPos) : camPos;
    const rCam = v3Len(camECEF);
    const camDir = rCam > 1e-6 ? v3Scale(camECEF, 1 / rCam) : [0, 1, 0];
    const horizonCos = rCam > R_EARTH + 50 ? Math.max(-0.2, (R_EARTH - 15000) / rCam) : 1.0;
    const horizonAng = rCam > R_EARTH + 50 ? Math.acos(Math.min(1, Math.max(-1, horizonCos))) : 0.25;

    const budgetMs = opts.budgetMs != null ? opts.budgetMs : Infinity;
    const predictECEF = opts.predictECEF || null;
    const syncMode = !Number.isFinite(budgetMs);
    const t0 = syncMode ? 0 : performance.now();

    camera.updateMatrixWorld();
    this._projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._projScreen);

    for (const entry of this._cache.values()) entry.mesh.visible = false;

    const visibleLeaves = [];
    const buildQueue = [];
    const queuedKeys = new Set();
    let builtThisFrame = 0;
    let maxDepthReached = 0;

    const getOrBuildSync = (face, depth, ix, iy, key) => {
      let entry = this._cache.get(key);
      if (!entry || entry.dirty) {
        if (entry) {
          this.group.remove(entry.mesh);
          entry.geo.dispose();
          this._cache.delete(key);
        }
        entry = this._buildPatch(face, depth, ix, iy);
        this._cache.set(key, entry);
        builtThisFrame++;
      }
      return entry;
    };

    const showEntry = (entry) => {
      entry.lastUsed = this._frameId;
      if (!ft) {
        entry.mesh.position.set(
          entry.origin[0] - camPos[0],
          entry.origin[1] - camPos[1],
          entry.origin[2] - camPos[2]
        );
      }
      entry.mesh.visible = true;
      visibleLeaves.push(entry);
      if (entry.depth > maxDepthReached) maxDepthReached = entry.depth;
    };

    const enqueue = (face, depth, ix, iy, err) => {
      const key = `${face}_${depth}_${ix}_${iy}`;
      if (queuedKeys.has(key)) return;
      const cur = this._cache.get(key);
      if (cur && !cur.dirty) return;
      queuedKeys.add(key);
      buildQueue.push({ face, depth, ix, iy, key, err });
    };

    const visit = (face, depth, ix, iy) => {
      const step = 2 / (1 << depth);
      const uC = -1 + (ix + 0.5) * step;
      const vC = -1 + (iy + 0.5) * step;
      const dirC = cubeUVToUnitDir(face, uC, vC);
      const patchArcM = (R_EARTH * Math.PI * 0.5) / (1 << depth);
      const patchAngR = (patchArcM * 0.85) / R_EARTH;

      // 1. Horizon cull
      const cosAng = v3Dot(dirC, camDir);
      const maxAng = horizonAng + patchAngR + 0.14;
      if (maxAng < Math.PI && cosAng < Math.cos(maxAng)) return;

      // 2. Patch center & distance
      const estEcef = [dirC[0] * R_EARTH, dirC[1] * R_EARTH, dirC[2] * R_EARTH];
      const rxE = estEcef[0] - camECEF[0];
      const ryE = estEcef[1] - camECEF[1];
      const rzE = estEcef[2] - camECEF[2];
      const dist = Math.hypot(rxE, ryE, rzE);
      const boundR = patchArcM * 0.85 + 9000;

      // 3. Frustum cull
      if (depth >= 2) {
        if (ft) {
          const estW = ft.ecefToWorld(estEcef);
          this._sphere.center.set(estW[0], estW[1], estW[2]);
        } else {
          this._sphere.center.set(rxE, ryE, rzE);
        }
        this._sphere.radius = boundR;
        if (!this._frustum.intersectsSphere(this._sphere)) return;
      }

      // 4. Split criterion
      const screenErr = patchArcM / Math.max(1.5, dist - patchArcM * 0.65);
      const needSplit = depth < this.minDepth || (depth < this.maxDepth && screenErr > this.splitRatio);
      const key = `${face}_${depth}_${ix}_${iy}`;

      if (syncMode) {
        if (needSplit) {
          const nd = depth + 1, bx = ix << 1, by = iy << 1;
          visit(face, nd, bx, by);
          visit(face, nd, bx + 1, by);
          visit(face, nd, bx, by + 1);
          visit(face, nd, bx + 1, by + 1);
          return;
        }
        showEntry(getOrBuildSync(face, depth, ix, iy, key));
        return;
      }

      // Non-blocking mode: coarse parent stays visible until all 4 children are cached & clean!
      const own = this._cache.get(key);
      if (needSplit) {
        const nd = depth + 1, bx = ix << 1, by = iy << 1;
        const c00 = this._cache.get(`${face}_${nd}_${bx}_${by}`);
        const c10 = this._cache.get(`${face}_${nd}_${bx + 1}_${by}`);
        const c01 = this._cache.get(`${face}_${nd}_${bx}_${by + 1}`);
        const c11 = this._cache.get(`${face}_${nd}_${bx + 1}_${by + 1}`);
        const allReady = (c00 && !c00.dirty) && (c10 && !c10.dirty) && (c01 && !c01.dirty) && (c11 && !c11.dirty);
        if (allReady || (!own && depth < 2)) {
          if (own) own.lastUsed = this._frameId;
          visit(face, nd, bx, by);
          visit(face, nd, bx + 1, by);
          visit(face, nd, bx, by + 1);
          visit(face, nd, bx + 1, by + 1);
          return;
        }
        // Queue missing children prioritized by screen error, while keeping `own` visible!
        const childErr = screenErr * (depth < this.minDepth ? 10 : 1);
        enqueue(face, nd, bx, by, childErr);
        enqueue(face, nd, bx + 1, by, childErr);
        enqueue(face, nd, bx, by + 1, childErr);
        enqueue(face, nd, bx + 1, by + 1, childErr);
        if (own) {
          showEntry(own);
          return;
        }
        enqueue(face, depth, ix, iy, screenErr * 100);
        return;
      }

      if (own && !own.dirty) {
        showEntry(own);
      } else {
        if (own) showEntry(own); // show stale version until rebuilt within budget
        enqueue(face, depth, ix, iy, screenErr * 50);
      }
    };

    for (let f = 0; f < 6; f++) visit(f, 0, 0, 0);

    // Prefetch landing patches along rig.fly destination (lower priority than visible missing coverage,
    // higher priority than far-away refinements so landing site is ready before descent finishes!)
    if (!syncMode && predictECEF) {
      const pLen = v3Len(predictECEF);
      const pDir = pLen > 1e-6 ? v3Scale(predictECEF, 1 / pLen) : [0, 1, 0];
      const visitPredict = (face, depth, ix, iy) => {
        const step = 2 / (1 << depth);
        const uC = -1 + (ix + 0.5) * step;
        const vC = -1 + (iy + 0.5) * step;
        const dirC = cubeUVToUnitDir(face, uC, vC);
        const patchArcM = (R_EARTH * Math.PI * 0.5) / (1 << depth);
        const ang = Math.acos(Math.max(-1, Math.min(1, v3Dot(dirC, pDir))));
        if (ang * R_EARTH > patchArcM * 1.35 + Math.max(400, pLen - R_EARTH) * 2.5) return;
        const estEcef = [dirC[0] * R_EARTH, dirC[1] * R_EARTH, dirC[2] * R_EARTH];
        const dist = Math.hypot(estEcef[0] - predictECEF[0], estEcef[1] - predictECEF[1], estEcef[2] - predictECEF[2]);
        const err = patchArcM / Math.max(1.5, dist - patchArcM * 0.65);
        const key = `${face}_${depth}_${ix}_${iy}`;
        const own = this._cache.get(key);
        if (!own || own.dirty) {
          enqueue(face, depth, ix, iy, err * 0.65);
          return; // build parent before children
        }
        own.lastUsed = this._frameId;
        if (depth < Math.min(this.maxDepth, 15) && (depth < this.minDepth || err > this.splitRatio)) {
          const nd = depth + 1, bx = ix << 1, by = iy << 1;
          visitPredict(face, nd, bx, by);
          visitPredict(face, nd, bx + 1, by);
          visitPredict(face, nd, bx, by + 1);
          visitPredict(face, nd, bx + 1, by + 1);
        }
      };
      for (let f = 0; f < 6; f++) visitPredict(f, 0, 0, 0);
    }

    // Build queued patches strictly within per-frame ms budget (coarsest / highest screen error first)
    if (!syncMode && buildQueue.length) {
      buildQueue.sort((a, b) => b.err - a.err);
      const maxBuild = opts.maxBuild != null ? opts.maxBuild : 24;
      for (let i = 0; i < buildQueue.length && builtThisFrame < maxBuild; i++) {
        if (builtThisFrame > 0 && (performance.now() - t0) >= budgetMs) break;
        const q = buildQueue[i];
        const entry = getOrBuildSync(q.face, q.depth, q.ix, q.iy, q.key);
        entry.lastUsed = this._frameId;
      }
    }

    // Evict LRU patches while ALWAYS keeping depth <= 2 global base shell resident (instant coarse fallback anywhere on Earth!)
    if (this._cache.size > this.maxCache) {
      const entries = Array.from(this._cache.values()).sort((a, b) => a.lastUsed - b.lastUsed);
      const toDrop = this._cache.size - this.maxCache;
      let dropped = 0;
      for (let i = 0; i < entries.length && dropped < toDrop; i++) {
        const e = entries[i];
        if (e.lastUsed === this._frameId || e.depth <= 2) continue;
        this.group.remove(e.mesh);
        e.geo.dispose();
        this._cache.delete(e.key);
        dropped++;
      }
    }

    let tris = 0;
    for (let i = 0; i < visibleLeaves.length; i++) tris += visibleLeaves[i].tris;
    this._lastStats = {
      visiblePatches: visibleLeaves.length,
      tris,
      maxDepth: maxDepthReached,
      cacheSize: this._cache.size,
      builtThisFrame,
      pendingBuilds: Math.max(0, buildQueue.length - builtThisFrame),
    };
    return this._lastStats;
  }

  getStats() { return this._lastStats; }

  dispose() {
    for (const e of this._cache.values()) {
      this.group.remove(e.mesh);
      e.geo.dispose();
    }
    this._cache.clear();
  }
}

/* ── Exact-Plane Non-Uniform Coordinate-Grid CSG Underground Mesher ─────────────────────────
 * Solves sagging floors & rounded corners cleanly:
 *   1. Extracts exact local (X, Y, Z) plane coordinates from every BOX edit in the dug region so
 *      box floors, ceilings, walls, and pillars align to EXACT geometric planes (0.000 mm sag!).
 *   2. Subdivides intervals overlapped by curved CAPSULE / ELLIPSOID edits at `curveStep` (0.6 m)
 *      so circular vertical shafts and natural caverns carve cleanly right through flat floors.
 *   3. Emits unshared flat quads with exact analytical face normals (±east, ±up, ±south) ->
 *      razor-sharp 90-degree corners, zero normal bleeding, watertight underground rooms! */

function buildAxisPlanes(lo, hi, exactCoords, curvedRanges, curveStep = 0.65, maxPlanes = 72) {
  const pts = [lo, hi];
  for (let i = 0; i < exactCoords.length; i++) {
    const v = exactCoords[i];
    if (v > lo + 0.02 && v < hi - 0.02) pts.push(v);
  }
  for (let i = 0; i < curvedRanges.length; i++) {
    const a = Math.max(lo, curvedRanges[i][0]);
    const b = Math.min(hi, curvedRanges[i][1]);
    if (b <= a) continue;
    const steps = Math.max(1, Math.min(24, Math.ceil((b - a) / curveStep)));
    for (let k = 0; k <= steps; k++) {
      pts.push(a + (k / steps) * (b - a));
    }
  }
  pts.sort((a, b) => a - b);
  const uniq = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i] - uniq[uniq.length - 1] > 0.04) uniq.push(pts[i]);
  }
  // Ensure outer boundary hi is preserved
  if (hi - uniq[uniq.length - 1] > 0.01) uniq[uniq.length - 1] = hi;
  // Cap plane count if huge number of curved ranges
  if (uniq.length > maxPlanes) {
    const keep = [uniq[0]];
    const exactSet = new Set(exactCoords.map(v => Math.round(v * 20)));
    const stride = (uniq.length - 1) / (maxPlanes - 1);
    for (let i = 1; i < uniq.length - 1; i++) {
      if (exactSet.has(Math.round(uniq[i] * 20)) || Math.floor(i / stride) !== Math.floor((i - 1) / stride)) {
        keep.push(uniq[i]);
      }
    }
    keep.push(uniq[uniq.length - 1]);
    return keep;
  }
  return uniq;
}

export function buildLocalUndergroundMesh({
  anchorECEF, east, up, south,
  editStore, baseElevFn,
  halfX = 22, minY = -22, maxY = 3, halfZ = 22,
  curveStep = 0.65,
  material,
  ignore = null, // Set of edit ids drawn by someone else (architect walls and houses above the ground)
  inLocalWorld = false, // true -> vertices in local tangent coords (world.html); false -> ECEF RTC (planet.html)
}) {
  // 1. Gather edits overlapping this local bounding box to extract EXACT box planes!
  const padM = Math.max(halfX, halfZ, Math.abs(minY), Math.abs(maxY)) + 4;
  const padMm = toInt(padM * MM_PER_M);
  const axMm = toInt(anchorECEF[0] * MM_PER_M);
  const ayMm = toInt(anchorECEF[1] * MM_PER_M);
  const azMm = toInt(anchorECEF[2] * MM_PER_M);
  const localEdits = editStore.queryBoxMm(
    axMm - padMm, ayMm - padMm, azMm - padMm,
    axMm + padMm, ayMm + padMm, azMm + padMm
  );

  const exactX = [], exactY = [0], exactZ = [];
  const curveX = [], curveY = [], curveZ = [], round = []; // round: capsules and ellipsoids in the local frame

  const ecefMToLocal = (px, py, pz) => {
    const dx = px - anchorECEF[0], dy = py - anchorECEF[1], dz = pz - anchorECEF[2];
    return [
      dx * east[0] + dy * east[1] + dz * east[2],
      dx * up[0] + dy * up[1] + dz * up[2],
      dx * south[0] + dy * south[1] + dz * south[2],
    ];
  };

  for (let i = 0; i < localEdits.length; i++) {
    const e = localEdits[i];
    if (e.shape === EDIT_SHAPE.BOX) {
      const lc = ecefMToLocal(e.c[0] / MM_PER_M, e.c[1] / MM_PER_M, e.c[2] / MM_PER_M);
      const hx = e.hx / MM_PER_M, hy = e.hy / MM_PER_M, hz = e.hz / MM_PER_M;
      // Check if box is aligned with local (east, up, south) -> add exact faces!
      const alignX = Math.abs((e.ax[0] * east[0] + e.ax[1] * east[1] + e.ax[2] * east[2]) / 1073741824);
      const alignY = Math.abs((e.ay[0] * up[0] + e.ay[1] * up[1] + e.ay[2] * up[2]) / 1073741824);
      if (alignX > 0.99 && alignY > 0.99) {
        exactX.push(lc[0] - hx, lc[0] + hx);
        exactY.push(lc[1] - hy, lc[1] + hy);
        exactZ.push(lc[2] - hz, lc[2] + hz);
      } else {
        const rm = Math.hypot(hx, hy, hz);
        curveX.push([lc[0] - rm, lc[0] + rm]);
        curveY.push([lc[1] - hy, lc[1] + hy]);
        curveZ.push([lc[2] - rm, lc[2] + rm]);
      }
    } else if (e.shape === EDIT_SHAPE.CAPSULE) {
      const la = ecefMToLocal(e.a[0] / MM_PER_M, e.a[1] / MM_PER_M, e.a[2] / MM_PER_M);
      const lb = ecefMToLocal(e.b[0] / MM_PER_M, e.b[1] / MM_PER_M, e.b[2] / MM_PER_M);
      const r = e.r / MM_PER_M;
      round.push({ a: la, b: lb, r, out: e.kind === EDIT_KIND.VOID ? -1 : 1 });
      curveX.push([Math.min(la[0], lb[0]) - r, Math.max(la[0], lb[0]) + r]);
      curveY.push([Math.min(la[1], lb[1]) - r, Math.max(la[1], lb[1]) + r]);
      curveZ.push([Math.min(la[2], lb[2]) - r, Math.max(la[2], lb[2]) + r]);
    } else if (e.shape === EDIT_SHAPE.ELLIPSOID) {
      const lc = ecefMToLocal(e.c[0] / MM_PER_M, e.c[1] / MM_PER_M, e.c[2] / MM_PER_M);
      const rx = e.rx / MM_PER_M, ry = e.ry / MM_PER_M, rz = e.rz / MM_PER_M;
      const own = v => [0, 1, 2].map(k => (v[k] * 1) / 1073741824), ax = own(e.ax), ay = own(e.ay), az = own(e.az), inLocal = v => [east, up, south].map(b => v[0] * b[0] + v[1] * b[1] + v[2] * b[2]);
      round.push({ c: lc, ax: [inLocal(ax), inLocal(ay), inLocal(az)], s: [rx, ry, rz], out: e.kind === EDIT_KIND.VOID ? -1 : 1 });
      curveX.push([lc[0] - rx, lc[0] + rx]);
      curveY.push([lc[1] - ry, lc[1] + ry]);
      curveZ.push([lc[2] - rz, lc[2] + rz]);
    }
  }

  const xs = buildAxisPlanes(-halfX, halfX, exactX, curveX, curveStep);
  const ys = buildAxisPlanes(minY, maxY, exactY, curveY, curveStep);
  const zs = buildAxisPlanes(-halfZ, halfZ, exactZ, curveZ, curveStep);
  const nx = xs.length - 1, ny = ys.length - 1, nz = zs.length - 1;

  // 2. Evaluate solidity & material at exact center of each rectilinear cell
  const solid = new Uint8Array(nx * ny * nz);
  const matId = new Uint8Array(nx * ny * nz);
  const cIdx = (x, y, z) => (y * nz + z) * nx + x;

  const llaA = unitDirToLngLat(up[0], up[1], up[2]);
  const baseSurfR = R_EARTH + baseElevFn(llaA.lng, llaA.lat, false);
  const baseSurfRMm = toInt(baseSurfR * MM_PER_M);

  for (let iy = 0; iy < ny; iy++) {
    const my = (ys[iy] + ys[iy + 1]) * 0.5;
    for (let iz = 0; iz < nz; iz++) {
      const mz = (zs[iz] + zs[iz + 1]) * 0.5;
      for (let ix = 0; ix < nx; ix++) {
        const mx = (xs[ix] + xs[ix + 1]) * 0.5;
        const px = anchorECEF[0] + east[0] * mx + up[0] * my + south[0] * mz;
        const py = anchorECEF[1] + east[1] * mx + up[1] * my + south[1] * mz;
        const pz = anchorECEF[2] + east[2] * mx + up[2] * my + south[2] * mz;
        const q = editStore.queryPointMm(
          toInt(px * MM_PER_M),
          toInt(py * MM_PER_M),
          toInt(pz * MM_PER_M),
          baseSurfRMm
        );
        const ci = cIdx(ix, iy, iz);
        solid[ci] = (ignore && q.solid && my > 0 && q.frontier.length && q.frontier.every(id => ignore.has(id))) ? 0 : q.solid ? 1 : 0;
        matId[ci] = q.mat;
      }
    }
  }

  // 3. Emit exact unshared flat quads on every SOLID <-> AIR cell boundary!
  //    Each face has crisp analytical normal (zero corner rounding, zero floor sag!).
  const MAT_PALETTE = [
    [0.34, 0.30, 0.26], // 0: bedrock
    [0.48, 0.44, 0.39], // 1: stone
    [0.42, 0.32, 0.22], // 2: earth
    [0.68, 0.58, 0.44], // 3: masonry (pillars/walls)
    [0.58, 0.58, 0.56], // 4: concrete
    [0.50, 0.54, 0.60], // 5: metal
    [0.46, 0.30, 0.16], // 6: timber
    [0.72, 0.68, 0.60], // 7: plaster
  ];

  const posOut = [];
  const norOut = [];
  const colOut = [];
  const idxOut = [];

  const basisX = inLocalWorld ? [1, 0, 0] : east;
  const basisY = inLocalWorld ? [0, 1, 0] : up;
  const basisZ = inLocalWorld ? [0, 0, 1] : south;

  const toOutPos = (lx, ly, lz) => [
    basisX[0] * lx + basisY[0] * ly + basisZ[0] * lz,
    basisX[1] * lx + basisY[1] * ly + basisZ[1] * lz,
    basisX[2] * lx + basisY[2] * ly + basisZ[2] * lz,
  ];
  const toOutNor = (nxL, nyL, nzL) => [
    basisX[0] * nxL + basisY[0] * nyL + basisZ[0] * nzL,
    basisX[1] * nxL + basisY[1] * nyL + basisZ[1] * nzL,
    basisX[2] * nxL + basisY[2] * nyL + basisZ[2] * nzL,
  ];

  /* Cells only approximate a round shaft or ramp. A face is true when solidity really changes across it; every other face
   * is a stair step of a curved wall, and its corners slide onto the curve (along the box planes they also belong to). */
  const solidAt = (l) => {
    const w = [0, 1, 2].map(k => toInt((anchorECEF[k] + east[k] * l[0] + up[k] * l[1] + south[k] * l[2]) * MM_PER_M));
    const q = editStore.queryPointMm(w[0], w[1], w[2], baseSurfRMm);
    return ignore && q.solid && l[1] > 0 && q.frontier.length && q.frontier.every(id => ignore.has(id)) ? false : q.solid;
  };
  const faces = [], corner = new Map(), keyOf = p => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)},${Math.round(p[2] * 1000)}`;
  const emitFace = (p0, p1, p2, p3, nL, mat, yMid, isFloor, isCeil) => {
    const axis = nL[0] ? 0 : nL[1] ? 1 : 2, pts = [p0, p1, p2, p3];
    let flat = true;
    if (round.length) {
      const mid = [0, 1, 2].map(k => (p0[k] + p2[k]) / 2), e = s => mid.map((v, k) => v + nL[k] * s);
      flat = !solidAt(e(0.012)) && solidAt(e(-0.012));
    }
    for (const p of pts) { const k = keyOf(p); let c = corner.get(k); if (!c) corner.set(k, c = { p, lock: [false, false, false], curved: false, to: null, n: null }); if (flat) c.lock[axis] = true; else c.curved = true; }
    faces.push([pts, nL, mat, yMid, isFloor, isCeil, flat]);
  };
  // signed distance and outward gradient of the nearest round edit
  const field = (s, p) => {
    if (s.r) {
      const ab = s.b.map((v, k) => v - s.a[k]), ap = p.map((v, k) => v - s.a[k]), t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / Math.max(1e-9, ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
      const d = ap.map((v, k) => v - ab[k] * t), l = Math.hypot(...d) || 1e-6;
      return [l - s.r, d.map(v => v / l)];
    }
    const d = p.map((v, k) => v - s.c[k]), q = s.ax.map((a, i) => (d[0] * a[0] + d[1] * a[1] + d[2] * a[2]) / s.s[i]), l = Math.hypot(...q) || 1e-6;
    const g = [0, 1, 2].map(k => s.ax.reduce((m, a, i) => m + a[k] * q[i] / (l * s.s[i]), 0)), gl = Math.hypot(...g) || 1e-6;
    return [(l - 1) / gl, g.map(v => v / gl)];
  };
  const slide = (c) => {
    c.to = c.p;
    if (!c.curved) return;
    let best = null, bd = curveStep * 1.6;
    for (const s of round) { const d = Math.abs(field(s, c.p)[0]); if (d < bd) { bd = d; best = s; } }
    if (!best) return;
    let p = c.p.slice(), g = null;
    for (let i = 0; i < 6; i++) {
      const [d, n] = field(best, p); g = n;
      const f = n.map((v, k) => (c.lock[k] ? 0 : v)), f2 = f[0] ** 2 + f[1] ** 2 + f[2] ** 2;
      if (f2 < 0.02) break;
      p = p.map((v, k) => v - f[k] * Math.max(-curveStep, Math.min(curveStep, d / f2)));
    }
    if (Math.hypot(p[0] - c.p[0], p[1] - c.p[1], p[2] - c.p[2]) < curveStep * 2) { const [d, n] = field(best, p); c.to = p; if (Math.abs(d) < 0.015) c.n = n.map(v => v * best.out); /* a corner held by two box planes stays a box corner */ }
  };
  const writeFace = (raw, nL, mat, yMid, isFloor, isCeil, flat) => {
    const cs = raw.map(p => corner.get(keyOf(p))), [p0, p1, p2, p3] = cs.map(c => c.to);
    const base = posOut.length / 3;
    const nw = toOutNor(nL[0], nL[1], nL[2]);
    const pal = MAT_PALETTE[mat % MAT_PALETTE.length];
    // Subtle architectural tinting: floors slightly darker stone, ceilings warm slate, walls crisp
    const shade = isFloor ? 0.88 : isCeil ? 0.78 : (0.92 + 0.08 * Math.sin(yMid * 1.1));
    const r = pal[0] * shade, g = pal[1] * shade, b = pal[2] * shade;
    const pts = [p0, p1, p2, p3];
    for (let k = 0; k < 4; k++) {
      const pw = toOutPos(pts[k][0], pts[k][1], pts[k][2]);
      posOut.push(pw[0], pw[1], pw[2]);
      let vn = nw;
      if (!flat && cs[k].n) { vn = toOutNor(...cs[k].n); }
      norOut.push(vn[0], vn[1], vn[2]);
      colOut.push(r, g, b);
    }
    idxOut.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let iy = 0; iy < ny; iy++) {
    const y0 = ys[iy], y1 = ys[iy + 1], ym = (y0 + y1) * 0.5;
    for (let iz = 0; iz < nz; iz++) {
      const z0 = zs[iz], z1 = zs[iz + 1];
      for (let ix = 0; ix < nx; ix++) {
        const ci = cIdx(ix, iy, iz);
        if (!solid[ci]) continue;
        const x0 = xs[ix], x1 = xs[ix + 1];
        const m = matId[ci];

        // +X face (normal +east)
        if (ix + 1 < nx && !solid[cIdx(ix + 1, iy, iz)]) {
          emitFace([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0], m, ym, false, false);
        }
        // -X face (normal -east)
        if (ix > 0 && !solid[cIdx(ix - 1, iy, iz)]) {
          emitFace([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], [-1, 0, 0], m, ym, false, false);
        }
        // +Y face (FLOOR! normal +up) — skip untouched outer ground surface at y1 ≈ 0
        if (iy + 1 < ny && !solid[cIdx(ix, iy + 1, iz)]) {
          if (y1 < -0.25) {
            emitFace([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0], m, ym, true, false);
          }
        }
        // -Y face (CEILING! normal -up)
        if (iy > 0 && !solid[cIdx(ix, iy - 1, iz)]) {
          emitFace([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [0, -1, 0], m, ym, false, true);
        }
        // +Z face (normal +south)
        if (iz + 1 < nz && !solid[cIdx(ix, iy, iz + 1)]) {
          emitFace([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], m, ym, false, false);
        }
        // -Z face (normal -south)
        if (iz > 0 && !solid[cIdx(ix, iy, iz - 1)]) {
          emitFace([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], m, ym, false, false);
        }
      }
    }
  }

  for (const c of corner.values()) slide(c);
  for (const f of faces) writeFace(...f);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norOut, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colOut, 3));
  geo.setIndex(idxOut);
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.userData.anchorECEF = anchorECEF.slice();
  return {
    mesh, geo,
    verts: posOut.length / 3,
    tris: idxOut.length / 3,
    planes: { nx, ny, nz, xs, ys, zs },
  };
}

/* Camera-windowed cylindrical tube mesh for a deep planetary capsule tunnel (e.g. through-the-Earth). */
export function createTunnelWindowMesh(tunnelEdit, material, segs = 24, rings = 32, windowM = 240, frameTransform = null) {
  const A = [tunnelEdit.a[0] / MM_PER_M, tunnelEdit.a[1] / MM_PER_M, tunnelEdit.a[2] / MM_PER_M];
  const B = [tunnelEdit.b[0] / MM_PER_M, tunnelEdit.b[1] / MM_PER_M, tunnelEdit.b[2] / MM_PER_M];
  const radius = tunnelEdit.r / MM_PER_M;
  const AB = v3Sub(B, A);
  const len = v3Len(AB);
  const axis = v3Scale(AB, 1 / Math.max(1, len));
  const ref = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t1 = v3Norm(v3Cross(axis, ref));
  const t2 = v3Norm(v3Cross(axis, t1));

  const row = segs + 1;
  const pos = new Float32Array((rings + 1) * row * 3);
  const nor = new Float32Array((rings + 1) * row * 3);
  const col = new Float32Array((rings + 1) * row * 3);
  const idx = new Uint16Array(rings * segs * 6);
  let ii = 0;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * row + s, b = a + 1, c = a + row, d = c + 1;
      idx[ii++] = a; idx[ii++] = c; idx[ii++] = b;
      idx[ii++] = b; idx[ii++] = c; idx[ii++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;

  const aDotAxis = v3Dot(A, axis);
  const disc = aDotAxis * aDotAxis - (v3Dot(A, A) - R_EARTH * R_EARTH);
  const sEarthMin = disc > 0 ? Math.max(0, -aDotAxis - Math.sqrt(disc)) : 0;
  const sEarthMax = disc > 0 ? Math.min(len, -aDotAxis + Math.sqrt(disc)) : len;

  const update = (camPos) => {
    const camECEF = frameTransform ? frameTransform.worldToEcef(camPos) : camPos;
    const relA = v3Sub(camECEF, A);
    const proj = v3Dot(relA, axis);
    const closest = v3Add(A, axis, Math.max(sEarthMin, Math.min(sEarthMax, proj)));
    const distPerp = v3Len(v3Sub(camECEF, closest));
    if (distPerp > windowM * 3) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    const sStart = Math.max(sEarthMin, proj - windowM);
    const sEnd = Math.min(sEarthMax, proj + windowM);
    if (sEnd <= sStart + 1) { mesh.visible = false; return; }
    const anchorE = v3Add(A, axis, (sStart + sEnd) * 0.5);

    let vi = 0;
    for (let r = 0; r <= rings; r++) {
      const sVal = sStart + (r / rings) * (sEnd - sStart);
      const center = v3Add(A, axis, sVal);
      const depthFrac = 1 - Math.min(1, v3Len(center) / R_EARTH);
      const stripe = ((Math.floor(sVal / 12) & 1) === 0) ? 1.0 : 0.72;
      const cr = (0.36 + depthFrac * 0.55) * stripe;
      const cg = (0.34 + depthFrac * 0.25) * stripe;
      const cb = (0.32 - depthFrac * 0.22) * stripe;

      for (let s = 0; s <= segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const rx = t1[0] * ca + t2[0] * sa;
        const ry = t1[1] * ca + t2[1] * sa;
        const rz = t1[2] * ca + t2[2] * sa;
        const offE = [
          (center[0] - anchorE[0]) + rx * radius,
          (center[1] - anchorE[1]) + ry * radius,
          (center[2] - anchorE[2]) + rz * radius,
        ];
        const offOut = frameTransform ? frameTransform.vecEcefToWorld(offE) : offE;
        const nOut = frameTransform ? frameTransform.vecEcefToWorld([-rx, -ry, -rz]) : [-rx, -ry, -rz];
        const o = vi * 3;
        pos[o] = offOut[0]; pos[o + 1] = offOut[1]; pos[o + 2] = offOut[2];
        nor[o] = nOut[0]; nor[o + 1] = nOut[1]; nor[o + 2] = nOut[2];
        col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
        vi++;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    if (frameTransform) {
      const aw = frameTransform.ecefToWorld(anchorE);
      mesh.position.set(aw[0], aw[1], aw[2]);
    } else {
      mesh.position.set(anchorE[0] - camECEF[0], anchorE[1] - camECEF[1], anchorE[2] - camECEF[2]);
    }
  };

  return { mesh, geo, update };
}
