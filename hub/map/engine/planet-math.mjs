/* tools/planet-math.mjs — High-precision planet-fixed ECEF geometry, real curvature visibility,
 * N-layer underground walker collision, and through-the-Earth gravity + continuous body frame.
 *
 * Coordinate convention (identical to tools/planet-state.mjs):
 *   R_EARTH = 6,371,000 m, right-handed Y-up ECEF (Y = North Pole):
 *     up(lng, lat)    = [ cos(lat)*cos(lng),  sin(lat), -cos(lat)*sin(lng) ]
 *     east(lng, lat)  = [ -sin(lng),          0,        -cos(lng)          ]
 *     north(lng, lat) = [-sin(lat)*cos(lng),  cos(lat),  sin(lat)*sin(lng) ]
 *     south(lng, lat) = -north
 *   det([east, up, south]) = +1 (matches local +x east, +y up, +z south).
 *
 * Through-the-Earth Gravity Model:
 *   Uniform-density spherical Earth (Newton's Shell Theorem), R = 6,371,000 m, g0 = 9.80665 m/s^2:
 *     - Inside (r <= R): a(P) = -(g0 / R) * P   (linear, zero singularity at r = 0)
 *     - Outside (r > R): a(P) = -(g0 * R^2 / r^3) * P
 *   Exact one-way fall time from surface to antipode = pi * sqrt(R / g0) = 2532.25 s = 42.20 min.
 */
/* Pure geodetic integer constants (zero dependency on game building modules). */
export const R_EARTH_M = 6371000;
export const R_EARTH_MM = 6371000000;
export const MM_PER_M = 1000;
export const UDEG_PER_DEG = 1000000;
export const FP_Q30 = 1073741824;
export const EDIT_KIND = Object.freeze({ VOID: 0, SOLID: 1 });
export const EDIT_SHAPE = Object.freeze({ CAPSULE: 1, BOX: 2, ELLIPSOID: 3 });
export function toInt(v) { return Math.round(Number(v) || 0); }
export function normalizeToQ30(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [toInt((x / l) * FP_Q30), toInt((y / l) * FP_Q30), toInt((z / l) * FP_Q30)];
}

export const R_EARTH = R_EARTH_M;
export const G0 = 9.80665;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/* ── Vec3 & Quaternion Float64 helpers (zero external dependency) ─────────────────────────── */

export function v3Dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function v3Len(a) { return Math.hypot(a[0], a[1], a[2]); }
export function v3Norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
}
export function v3Cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
export function v3Add(a, b, s = 1) { return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]; }
export function v3Sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function v3Scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }

/* Minimal-arc rotation of vector v from unit axis uFrom to unit axis uTo (Rodrigues parallel transport). */
export function rotateVecFromTo(v, uFrom, uTo) {
  const c = v3Dot(uFrom, uTo);
  if (c > 0.999999999999) return v.slice();
  if (c < -0.999999999999) {
    // 180-deg fallback: pick any orthogonal axis
    const ortho = Math.abs(uFrom[1]) < 0.9 ? v3Norm(v3Cross(uFrom, [0, 1, 0])) : v3Norm(v3Cross(uFrom, [1, 0, 0]));
    const d = v3Dot(v, ortho);
    return [2 * d * ortho[0] - v[0], 2 * d * ortho[1] - v[1], 2 * d * ortho[2] - v[2]];
  }
  const axis = v3Cross(uFrom, uTo);
  const k = 1 / (1 + c);
  const vx = v[0], vy = v[1], vz = v[2];
  const ax = axis[0], ay = axis[1], az = axis[2];
  // v' = v*c + (axis x v) + axis * (axis . v) * (1/(1+c))
  const cx = ay * vz - az * vy;
  const cy = az * vx - ax * vz;
  const cz = ax * vy - ay * vx;
  const ad = (ax * vx + ay * vy + az * vz) * k;
  return [vx * c + cx + ax * ad, vy * c + cy + ay * ad, vz * c + cz + az * ad];
}

/* Rotate vector v around unit axis k by angle rad. */
export function rotateAroundAxis(v, k, rad) {
  const c = Math.cos(rad), s = Math.sin(rad);
  const kv = v3Dot(k, v);
  const cx = k[1] * v[2] - k[2] * v[1];
  const cy = k[2] * v[0] - k[0] * v[2];
  const cz = k[0] * v[1] - k[1] * v[0];
  return [
    v[0] * c + cx * s + k[0] * kv * (1 - c),
    v[1] * c + cy * s + k[1] * kv * (1 - c),
    v[2] * c + cz * s + k[2] * kv * (1 - c),
  ];
}

/* ── Planet-Fixed ECEF & Tangent Frame ────────────────────────────────────────────────────── */

export function tangentFrame(lngDeg, latDeg) {
  const lon = lngDeg * DEG2RAD;
  const lat = latDeg * DEG2RAD;
  const cl = Math.cos(lon), sl = Math.sin(lon);
  const cp = Math.cos(lat), sp = Math.sin(lat);
  const up = [cp * cl, sp, -cp * sl];
  const east = [-sl, 0, -cl];
  const north = [-sp * cl, cp, sp * sl];
  const south = [-north[0], -north[1], -north[2]];
  return { up, east, north, south };
}

export function lngLatAltToECEF(lngDeg, latDeg, altM = 0) {
  const { up } = tangentFrame(lngDeg, latDeg);
  const r = R_EARTH + altM;
  return [up[0] * r, up[1] * r, up[2] * r];
}

export function ecefToLngLatAlt(x, y, z) {
  const r = Math.hypot(x, y, z);
  if (r < 1e-12) return { lng: 0, lat: 0, alt: -R_EARTH, r: 0 };
  const lat = Math.asin(Math.max(-1, Math.min(1, y / r))) * RAD2DEG;
  const lng = Math.atan2(-z, x) * RAD2DEG;
  return { lng, lat, alt: r - R_EARTH, r };
}

export function unitDirToLngLat(dx, dy, dz) {
  const l = Math.hypot(dx, dy, dz) || 1;
  const lat = Math.asin(Math.max(-1, Math.min(1, dy / l))) * RAD2DEG;
  const lng = Math.atan2(-dz, dx) * RAD2DEG;
  return { lng, lat };
}

/* Great-circle surface distance (metres) between two (lng, lat) points. */
export function geodesicDistance(lng1, lat1, lng2, lat2) {
  const a = tangentFrame(lng1, lat1).up;
  const b = tangentFrame(lng2, lat2).up;
  return R_EARTH * Math.acos(Math.max(-1, Math.min(1, v3Dot(a, b))));
}

/* Move along a geodesic starting at (lngDeg, latDeg) with bearingDeg (0=North, 90=East) by distM. */
export function destinationLngLat(lngDeg, latDeg, bearingDeg, distM) {
  const { up, east, north } = tangentFrame(lngDeg, latDeg);
  const br = bearingDeg * DEG2RAD;
  const dir = v3Add(v3Scale(north, Math.cos(br)), east, Math.sin(br));
  const ang = distM / R_EARTH;
  const p = v3Add(v3Scale(up, Math.cos(ang)), dir, Math.sin(ang));
  return unitDirToLngLat(p[0], p[1], p[2]);
}

/* ── Real Curvature & Tower Horizon Visibility ────────────────────────────────────────────── */

/* Exact minimum tower height (m) needed to peek above the spherical horizon from ground (h_obs=0)
 * at surface geodesic distance d (m):  h_needed = R * (1 / cos(d / R) - 1). */
export function curvatureNeededHeight(distM, R = R_EARTH) {
  const theta = distM / R;
  if (theta >= Math.PI / 2 - 1e-6) return Infinity;
  return R * (1 / Math.cos(theta) - 1);
}

/* Horizon geodesic distance (m) from observer at altitude hObsM above sphere radius R. */
export function horizonArcDistance(hObsM, R = R_EARTH) {
  const h = Math.max(0, hObsM);
  return R * Math.acos(R / (R + h));
}

/* Exact ECEF line-of-sight check between two planet-fixed points P1, P2 against sphere radius R.
 * Returns { visible, minRadiusM, clearanceM }. */
export function lineOfSightSphere(p1, p2, R = R_EARTH) {
  const d = v3Sub(p2, p1);
  const len2 = v3Dot(d, d);
  if (len2 < 1e-12) {
    const r = v3Len(p1);
    return { visible: r >= R, minRadiusM: r, clearanceM: r - R };
  }
  const t = Math.max(0, Math.min(1, -v3Dot(p1, d) / len2));
  const closest = v3Add(p1, d, t);
  const minR = v3Len(closest);
  return { visible: minR >= R - 1e-3, minRadiusM: minR, clearanceM: minR - R };
}

/* How much of a vertical tower (heightM) at surface distance distM is visible above the spherical
 * horizon for an observer at observerAltM. */
export function towerVisibility(distM, towerHeightM, observerAltM = 2, R = R_EARTH) {
  const dObs = horizonArcDistance(observerAltM, R);
  const rem = Math.max(0, distM - dObs);
  const hiddenM = rem > 0 ? curvatureNeededHeight(rem, R) : 0;
  const visibleM = Math.max(0, towerHeightM - hiddenM);
  return {
    hiddenM,
    visibleM,
    visible: visibleM > 0,
    neededHeightM: hiddenM,
  };
}

/* Screen-size projection (pixels) for fading small structures by screen size, never altitude mode. */
export function projectedScreenPx(worldSizeM, distM, fovDeg = 55, screenH = 720) {
  const tanHalf = Math.tan((fovDeg * DEG2RAD) / 2);
  return (worldSizeM / Math.max(0.1, distM)) * (screenH / (2 * tanHalf));
}

/* ── Through-the-Earth Gravity & Continuous-Orientation Body ──────────────────────────────── */

/* Uniform-density Earth gravity acceleration vector (m/s^2) at ECEF position P (metres).
 *   r <= R: a = -(g0 / R) * P          (exact harmonic oscillator, smooth through r = 0)
 *   r >  R: a = -(g0 * R^2 / r^3) * P  (inverse-square outside planet) */
export function gravityAccelECEF(p, R = R_EARTH, g0 = G0) {
  const r = v3Len(p);
  if (r <= R) {
    const k = -g0 / R;
    return [p[0] * k, p[1] * k, p[2] * k];
  }
  const k = -(g0 * R * R) / (r * r * r);
  return [p[0] * k, p[1] * k, p[2] * k];
}

/* Theoretical one-way fall time through uniform-density Earth (seconds): pi * sqrt(R / g0) ≈ 2532.25 s. */
export function theoreticalFallTimeSec(R = R_EARTH, g0 = G0) {
  return Math.PI * Math.sqrt(R / g0);
}

/* PlanetBody: simulates a player/probe moving anywhere on, inside, or straight through the Earth
 * with depth-dependent central gravity and continuous body orientation (no 180-deg flip at r=0). */
export class PlanetBody {
  constructor(lngDeg, latDeg, altM = 0) {
    const f = tangentFrame(lngDeg, latDeg);
    this.pos = lngLatAltToECEF(lngDeg, latDeg, altM);
    this.vel = [0, 0, 0];
    this.up = f.up.slice();
    this.forward = f.north.slice();
    this.right = f.east.slice();
    this.t = 0;
    this.maxStepAngleDeg = 0;
    this.minRadiusM = v3Len(this.pos);
    this.maxSpeedMs = 0;
    this.passedCenter = false;
    this._entryDir = f.up.slice();
  }

  /* Update body orientation smoothly toward desired up vector with bounded angular speed (rad/s).
   * Through the core (r < coreBlendR), smoothly rolls from +entryDir toward -entryDir as a
   * continuous function of signed projection s = dot(pos, entryDir) so orientation is C1 smooth
   * across r = 0 with ZERO instantaneous 180-deg flip! */
  _updateOrientation(dt, maxTurnRadPerSec = 0.025) {
    const prevUp = this.up.slice();
    const r = v3Len(this.pos);
    const coreBlendR = 0.35 * R_EARTH; // smooth core reorientation zone

    let targetUp;
    if (r > coreBlendR) {
      targetUp = v3Scale(this.pos, 1 / r);
    } else {
      // Smoothly rotate from +entryDir (s = +coreBlendR) through forward (s = 0) to -entryDir (s = -coreBlendR)
      const s = Math.max(-1, Math.min(1, v3Dot(this.pos, this._entryDir) / coreBlendR));
      const theta = ((1 - s) * 0.5) * Math.PI; // 0 -> pi smoothly
      // Pick stable pitch plane orthogonal to entryDir using initial forward
      const pitchAxis = v3Norm(this.right);
      targetUp = rotateAroundAxis(this._entryDir, pitchAxis, -theta);
    }

    const dot = Math.max(-1, Math.min(1, v3Dot(prevUp, targetUp)));
    const ang = Math.acos(dot);
    const maxStep = Math.max(0.002, maxTurnRadPerSec * dt);
    let newUp;
    if (ang <= maxStep || ang < 1e-9) {
      newUp = targetUp;
    } else {
      const axis = v3Norm(v3Cross(prevUp, targetUp));
      newUp = rotateAroundAxis(prevUp, axis, maxStep);
    }
    newUp = v3Norm(newUp);

    // Parallel-transport forward and right to stay strictly orthonormal with newUp
    this.forward = v3Norm(rotateVecFromTo(this.forward, prevUp, newUp));
    this.right = v3Norm(v3Cross(this.forward, newUp));
    this.forward = v3Norm(v3Cross(newUp, this.right));
    this.up = newUp;

    const stepAngDeg = Math.acos(Math.max(-1, Math.min(1, v3Dot(prevUp, this.up)))) * RAD2DEG;
    if (stepAngDeg > this.maxStepAngleDeg) this.maxStepAngleDeg = stepAngDeg;
  }

  /* Symplectic Velocity-Verlet step under central depth-dependent gravity. */
  stepFreeFall(dt, editStore = null, baseElevFn = null) {
    const a0 = gravityAccelECEF(this.pos);
    // Half-kick velocity + drift position
    const vh = v3Add(this.vel, a0, 0.5 * dt);
    const nextPos = v3Add(this.pos, vh, dt);

    // Optional containment check against editStore (verifies body is actually falling inside a dug tunnel!)
    if (editStore && baseElevFn) {
      const lla = ecefToLngLatAlt(nextPos[0], nextPos[1], nextPos[2]);
      const baseR = (R_EARTH + baseElevFn(lla.lng, lla.lat)) * MM_PER_M;
      const q = editStore.queryPointMm(
        toInt(nextPos[0] * MM_PER_M),
        toInt(nextPos[1] * MM_PER_M),
        toInt(nextPos[2] * MM_PER_M),
        toInt(baseR)
      );
      if (q.solid) {
        // Hit solid rock: stop!
        this.vel = [0, 0, 0];
        return { hitSolid: true, pos: this.pos.slice() };
      }
    }

    const a1 = gravityAccelECEF(nextPos);
    this.vel = v3Add(vh, a1, 0.5 * dt);
    this.pos = nextPos;
    this.t += dt;

    const r = v3Len(this.pos);
    if (r < this.minRadiusM) this.minRadiusM = r;
    const spd = v3Len(this.vel);
    if (spd > this.maxSpeedMs) this.maxSpeedMs = spd;
    if (v3Dot(this.pos, this._entryDir) < 0) this.passedCenter = true;

    this._updateOrientation(dt);
    return { hitSolid: false, r, speed: spd };
  }
}

/* Simulate falling straight through a dug tunnel from (startLng, startLat) without assuming the exit!
 * Computes the exit (lng, lat, alt) purely by integrating gravity along the tunnel until emergence. */
export function simulateThroughEarthFall(editStore, startLng, startLat, baseElevFn = () => 0, dt = 1.0) {
  const startElev = baseElevFn(startLng, startLat);
  const body = new PlanetBody(startLng, startLat, startElev + 2);
  // Small initial downward nudge into the open shaft
  body.vel = v3Scale(body.up, -1.0);
  const samples = [];
  const maxSteps = 4000; // > 66 min at dt=1s

  for (let i = 0; i < maxSteps; i++) {
    const res = body.stepFreeFall(dt, editStore, baseElevFn);
    if (i % 60 === 0) {
      const lla = ecefToLngLatAlt(body.pos[0], body.pos[1], body.pos[2]);
      samples.push({
        t: body.t,
        r: lla.r,
        alt: lla.alt,
        speed: v3Len(body.vel),
        up: body.up.slice(),
        pos: body.pos.slice(),
      });
    }
    if (res.hitSolid) {
      return {
        emerged: false,
        reason: 'hit_solid',
        tSec: body.t,
        exit: ecefToLngLatAlt(body.pos[0], body.pos[1], body.pos[2]),
        maxStepAngleDeg: body.maxStepAngleDeg,
        minRadiusM: body.minRadiusM,
        maxSpeedMs: body.maxSpeedMs,
        samples,
      };
    }
    // Check emergence on the far side (passed center and reached/passed surface radius)
    if (body.passedCenter) {
      const lla = ecefToLngLatAlt(body.pos[0], body.pos[1], body.pos[2]);
      const surfAlt = baseElevFn(lla.lng, lla.lat);
      if (lla.alt >= surfAlt - 1 || v3Dot(body.vel, v3Norm(body.pos)) <= 0) {
        samples.push({
          t: body.t,
          r: lla.r,
          alt: lla.alt,
          speed: v3Len(body.vel),
          up: body.up.slice(),
          pos: body.pos.slice(),
        });
        return {
          emerged: true,
          tSec: body.t,
          tMin: body.t / 60,
          exit: lla,
          maxStepAngleDeg: body.maxStepAngleDeg,
          minRadiusM: body.minRadiusM,
          maxSpeedMs: body.maxSpeedMs,
          finalUpDotRadial: v3Dot(body.up, v3Norm(body.pos)),
          samples,
        };
      }
    }
  }
  return {
    emerged: false,
    reason: 'timeout',
    tSec: body.t,
    exit: ecefToLngLatAlt(body.pos[0], body.pos[1], body.pos[2]),
    maxStepAngleDeg: body.maxStepAngleDeg,
    minRadiusM: body.minRadiusM,
    maxSpeedMs: body.maxSpeedMs,
    samples,
  };
}

/* ── N-Layer PlanetWalker: Walk on surface, enter caves, walk on floors, under ceilings, up shafts ── */

export class PlanetWalker {
  /**
   * @param {number} lngDeg
   * @param {number} latDeg
   * @param {PlanetEditStore} editStore
   * @param {(lng:number,lat:number)=>number} baseElevFn returns elevation in metres
   */
  constructor(lngDeg, latDeg, editStore, baseElevFn, opts = {}) {
    this.editStore = editStore;
    this.baseElevFn = baseElevFn;
    this.height = opts.height ?? 1.8;
    this.radius = opts.radius ?? 0.35;
    this.eyeH = opts.eyeH ?? 1.65;
    this.maxStep = opts.maxStep ?? 0.65;
    this.g = opts.gravity ?? G0;

    const elev = baseElevFn(lngDeg, latDeg);
    const startAlt = opts.startAlt != null ? opts.startAlt : elev;
    const f = tangentFrame(lngDeg, latDeg);
    this.pos = lngLatAltToECEF(lngDeg, latDeg, startAlt); // feet position in ECEF m
    this.up = f.up.slice();
    this.east = f.east.slice();
    this.south = f.south.slice();
    this.vr = 0; // radial velocity (m/s, positive = outward/up)
    this.onGround = true;
    this.collision = 'ground'; // ground | air | wall | ceiling | shaft
    this.floorR = v3Len(this.pos);
    this.ceilingR = Infinity;
    this._acc = 0;
  }

  eyePosECEF() {
    return v3Add(this.pos, this.up, this.eyeH);
  }

  lngLatAlt() {
    return ecefToLngLatAlt(this.pos[0], this.pos[1], this.pos[2]);
  }

  _solidAtECEF(p) {
    const lla = ecefToLngLatAlt(p[0], p[1], p[2]);
    const baseRMm = toInt((R_EARTH + this.baseElevFn(lla.lng, lla.lat)) * MM_PER_M);
    if (!this.editStore || this.editStore.activeCount === 0) {
      return lla.r * MM_PER_M <= baseRMm;
    }
    return this.editStore.queryPointMm(
      toInt(p[0] * MM_PER_M),
      toInt(p[1] * MM_PER_M),
      toInt(p[2] * MM_PER_M),
      baseRMm
    ).solid;
  }

  /* Query all solid radial intervals at ECEF position p -> find active floor <= rFeet + maxStep
   * and lowest ceiling > rFeet + 0.1. */
  _floorAndCeilingAt(p, rFeet) {
    const lla = ecefToLngLatAlt(p[0], p[1], p[2]);
    const baseR = R_EARTH + this.baseElevFn(lla.lng, lla.lat);
    if (!this.editStore || this.editStore.activeCount === 0) {
      return { floorR: baseR, ceilingR: Infinity, intervals: [{ r0: 0, r1: baseR }] };
    }
    const dirQ30 = normalizeToQ30(
      toInt(p[0] * MM_PER_M),
      toInt(p[1] * MM_PER_M),
      toInt(p[2] * MM_PER_M)
    );
    const ivsMm = this.editStore.queryRadialIntervalsMm(dirQ30, toInt(baseR * MM_PER_M));
    const intervals = ivsMm.map(iv => ({ r0: iv.r0 / MM_PER_M, r1: iv.r1 / MM_PER_M, mat: iv.mat }));

    let floorR = 0;
    let ceilingR = Infinity;
    for (let i = 0; i < intervals.length; i++) {
      const iv = intervals[i];
      // Floor: top of any solid interval whose top is reachable (<= rFeet + maxStep)
      if (iv.r1 <= rFeet + this.maxStep && iv.r1 > floorR) {
        floorR = iv.r1;
      }
      // Ceiling: bottom of any solid interval above feet (r0 > rFeet + 0.2)
      if (iv.r0 > rFeet + 0.2 && iv.r0 < ceilingR) {
        ceilingR = iv.r0;
      }
    }
    return { floorR, ceilingR, intervals };
  }

  /* Check if the player capsule at candidate feet position `cand` (radius r, height h) hits a wall. */
  _hitsWall(cand, upVec) {
    const checkHeights = [this.maxStep + 0.15, this.height * 0.55, this.height - 0.15];
    for (let i = 0; i < checkHeights.length; i++) {
      const h = checkHeights[i];
      const probe = v3Add(cand, upVec, h);
      if (this._solidAtECEF(probe)) return true;
    }
    return false;
  }

  /* Step walker in local tangent frame: input = { eastMs, southMs, climbMs, jump }. */
  step(dt, input = {}) {
    const STEP = 1 / 60;
    this._acc += Math.min(dt, 0.2);
    let guard = 0;
    while (this._acc >= STEP && guard++ < 12) {
      this._integrate(STEP, input);
      this._acc -= STEP;
    }
  }

  jump(v = 5.5) {
    if (this.onGround) {
      this.vr = v;
      this.onGround = false;
      this.collision = 'air';
    }
  }

  _integrate(dt, input) {
    const eastMs = input.eastMs || 0;
    const southMs = input.southMs || 0;
    const climbMs = input.climbMs || 0;
    if (input.jump && this.onGround) this.jump(input.jumpV || 5.5);

    const prevUp = this.up.slice();
    let rFeet = v3Len(this.pos);
    this.collision = this.onGround ? 'ground' : 'air';

    // 1. Horizontal tangent motion with per-axis wall slide
    const tryMove = (delta) => {
      if (v3Len(delta) < 1e-9) return true;
      const cand = v3Add(this.pos, delta);
      // Keep radial distance at current rFeet during horizontal test
      const candDir = v3Norm(cand);
      const candAtR = v3Scale(candDir, rFeet);
      if (!this._hitsWall(candAtR, candDir)) {
        this.pos = candAtR;
        return true;
      }
      return false;
    };

    const dEast = v3Scale(this.east, eastMs * dt);
    const dSouth = v3Scale(this.south, southMs * dt);
    const dFull = v3Add(dEast, dSouth);
    if (v3Len(dFull) > 1e-9) {
      if (!tryMove(dFull)) {
        let moved = false;
        if (v3Len(dEast) > 1e-9 && tryMove(dEast)) moved = true;
        if (v3Len(dSouth) > 1e-9 && tryMove(dSouth)) moved = true;
        if (!moved) this.collision = 'wall';
      }
    }

    // Update radial frame by parallel transport
    const newUp = v3Norm(this.pos);
    this.east = v3Norm(rotateVecFromTo(this.east, prevUp, newUp));
    this.south = v3Norm(v3Cross(this.east, newUp));
    this.east = v3Norm(v3Cross(newUp, this.south));
    this.up = newUp;
    rFeet = v3Len(this.pos);

    // 2. Query N-layer floor & ceiling at new column
    const fc = this._floorAndCeilingAt(this.pos, rFeet);
    this.floorR = fc.floorR;
    this.ceilingR = fc.ceilingR;

    // 3. Vertical motion: climbing shaft OR gravity + floor snap + ceiling block
    if (climbMs !== 0) {
      let targetR = rFeet + climbMs * dt;
      // Enforce ceiling and floor bounds while climbing
      if (targetR + this.height > fc.ceilingR) {
        targetR = Math.max(fc.floorR, fc.ceilingR - this.height);
        this.collision = 'ceiling';
      } else if (targetR < fc.floorR) {
        targetR = fc.floorR;
        this.onGround = true;
        this.collision = 'ground';
      } else {
        this.onGround = false;
        this.collision = 'shaft';
      }
      this.vr = 0;
      this.pos = v3Scale(this.up, targetR);
      return;
    }

    // Depth-dependent gravity magnitude g(r) = g0 * min(1, r/R)
    const gLocal = this.g * (rFeet <= R_EARTH ? rFeet / R_EARTH : (R_EARTH * R_EARTH) / (rFeet * rFeet));

    if (!this.onGround || rFeet - fc.floorR > this.maxStep) {
      this.onGround = false;
      this.vr -= gLocal * dt;
      let nextR = rFeet + this.vr * dt;
      // Ceiling collision
      if (this.vr > 0 && nextR + this.height >= fc.ceilingR) {
        nextR = fc.ceilingR - this.height;
        this.vr = 0;
        this.collision = 'ceiling';
      }
      // Floor landing
      if (this.vr <= 0 && nextR <= fc.floorR) {
        nextR = fc.floorR;
        this.vr = 0;
        this.onGround = true;
        if (this.collision !== 'wall') this.collision = 'ground';
      }
      this.pos = v3Scale(this.up, nextR);
    } else {
      // Snap smoothly to reachable floor (including steps <= maxStep)
      let nextR = fc.floorR;
      if (nextR + this.height > fc.ceilingR) {
        nextR = Math.max(rFeet, fc.ceilingR - this.height);
      }
      this.vr = 0;
      this.onGround = true;
      this.pos = v3Scale(this.up, nextR);
    }
  }
}
