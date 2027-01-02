/* parts/earth-view/rig.mjs — the one camera of the map, from a street to the whole Earth.
 *
 * It stands on the globe itself: a focus on the sphere, a distance, a heading and a tilt. There is no flat map and no
 * edge, so a hand can pull Asia away and let America in. What is under the finger stays under the finger: dragging and
 * zooming turn the globe until the same ground is there again. Pure Float64 math, no scene, no DOM, no allocation worth
 * naming; every call is a few microseconds.
 *
 * Axes are planet-fixed, +Y = north pole, lng 0 = +X, 90E = -Z (the same as tools/planet-math.mjs). */

export const R = 6371000;
const D = Math.PI / 180, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const turn = (v, k, t) => { const c = Math.cos(t), s = Math.sin(t), d = dot(k, v) * (1 - c), x = cross(k, v); return [v[0] * c + x[0] * s + k[0] * d, v[1] * c + x[1] * s + k[1] * d, v[2] * c + x[2] * s + k[2] * d]; };
export const dirOf = (lng, lat) => { const c = Math.cos(lat * D); return [c * Math.cos(lng * D), Math.sin(lat * D), -c * Math.sin(lng * D)]; };
export const placeOf = (d) => ({ lng: Math.atan2(-d[2], d[0]) / D, lat: Math.asin(clamp(d[1], -1, 1)) / D });

const TAU = 0.05;        // seconds for a zoom to close most of its way: felt as weight, never as waiting
const FLAT0 = 1.5e5, FLAT1 = 2.5e6; // from here to here the tilt melts away: from space one looks straight down
const POLE = Math.sin(89.2 * D);

export class MapRig {
  /** elev(lng, lat) -> metres above the sphere. */
  constructor({ elev = () => 0, lng = 0, lat = 0, dist = 800, az = 0, pol = 0.9, fov = 58, aspect = 1, min = 12, max = 3e7 } = {}) {
    Object.assign(this, { elev, az, pol, fov, aspect, min, max }); this.dist = this.goal = clamp(dist, min, max);
    this.dir = dirOf(lng, lat); this.pin = null; this.spin = null; this.fly = null; this._trail = null; this._h = null; this.lean = 0;
  }
  get lng() { return placeOf(this.dir).lng; }
  get lat() { return placeOf(this.dir).lat; }
  get still() { return !this._low && !this.lean && !this.fly && !this.spin && Math.abs(Math.log(this.goal / this.dist)) < 1e-4; }
  _ground(d = this.dir) { const p = placeOf(d); return Math.max(0, this.elev(p.lng, p.lat)); }
  /** What the eye hangs from. It follows the land softly, and holds still while a hand holds the globe. */
  height() { return this.base == null ? (this.base = this._ground()) : this.base; }
  /** The ground changed under the focus (a tile arrived, somebody dug): settle on it at once. */
  touch() { this.base = null; }
  _face(d) { if (Math.abs(d[1]) > POLE) { const k = Math.cos(89.2 * D) / (Math.hypot(d[0], d[2]) || 1e-9); d = Math.hypot(d[0], d[2]) < 1e-9 ? [Math.cos(89.2 * D), Math.sign(d[1]) * POLE, 0] : [d[0] * k, Math.sign(d[1]) * POLE, d[2] * k]; } this.dir = unit(d); }
  frame(d = this.dir) { const l = Math.hypot(d[0], d[2]) || 1e-9, east = [d[2] / l, 0, -d[0] / l], south = cross(east, d); return { up: d, east, south }; }
  /** The globe turns in the hand and the picture with it; how far north has leaned away is kept, and given back later. */
  _roll(k, t) {
    const f = this.frame(), a = Math.sin(this.az), b = Math.cos(this.az), h = turn([0, 1, 2].map((i) => f.east[i] * a + f.south[i] * b), k, t); this._face(turn(this.dir, k, t));
    const n = this.frame(), az = Math.atan2(dot(h, n.east), dot(h, n.south)), d = Math.atan2(Math.sin(az - this.az), Math.cos(az - this.az)); this.az += d; this.lean += d;
  }
  tilt(dist = this.dist) { return this.pol * (1 - smooth(Math.log(FLAT0), Math.log(FLAT1), Math.log(dist))); }

  set({ lng, lat, dist, az, pol } = {}) {
    if (lng != null || lat != null) this._face(dirOf(lng != null ? lng : this.lng, lat != null ? lat : this.lat));
    if (dist != null) this.dist = this.goal = clamp(dist, this.min, this.max); if (az != null) this.az = az; if (pol != null) this.pol = clamp(pol, 0.02, 1.48);
    this.pin = this.spin = this.fly = null; this.lean = 0; this.base = null; return this;
  }

  /** Where the eye is and which way is up, planet-fixed metres. */
  pose() {
    const f = this.frame(), t = this.tilt(), s = Math.sin(t), c = Math.cos(t), a = Math.sin(this.az), b = Math.cos(this.az), h = R + this.height(), n = this.dist;
    const back = [0, 1, 2].map((i) => f.up[i] * c + (f.east[i] * a + f.south[i] * b) * s), target = f.up.map((v) => v * h), eye = target.map((v, i) => v + back[i] * n);
    // The eye never goes under the ground it flies over.
    const r = Math.hypot(eye[0], eye[1], eye[2]), up = unit(eye), p = placeOf(up), low = R + Math.max(0, this.elev(p.lng, p.lat)) + Math.min(3, n * 0.2);
    if (r < low) for (let i = 0; i < 3; i++) eye[i] = up[i] * low;
    const look = unit([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]), head = [0, 1, 2].map((i) => -(f.east[i] * a + f.south[i] * b) * c + f.up[i] * s), right = unit(cross(look, head)), top = cross(right, look);
    return { eye, target, look, right, up: top, alt: Math.hypot(eye[0], eye[1], eye[2]) - R };
  }
  /** The ground under a point of the screen (-1..1, y up), as a unit direction; null where there is sky. */
  hit(x, y, p = this.pose()) {
    const k = Math.tan(this.fov * D / 2), d = unit([0, 1, 2].map((i) => p.look[i] + p.right[i] * x * k * this.aspect + p.up[i] * y * k));
    let r = R + this.height(), g = null;
    for (let i = 0; i < 9; i++) {
      const b = dot(p.eye, d), q = b * b - (dot(p.eye, p.eye) - r * r); if (q < 0) return g; const t = -b - Math.sqrt(q); if (t < 0) return g;
      g = unit([p.eye[0] + d[0] * t, p.eye[1] + d[1] * t, p.eye[2] + d[2] * t]); if (this.dist > 4e5) return g;
      const at = placeOf(g), n = R + Math.max(0, this.elev(at.lng, at.lat)); if (Math.abs(n - r) < 0.02) return g; r = n;
    }
    return g;
  }
  /** The same on a bare sphere of radius r: exact, and what a drag holds on to. */
  _shell(x, y, r, p = this.pose()) { const k = Math.tan(this.fov * D / 2), d = unit([0, 1, 2].map((i) => p.look[i] + p.right[i] * x * k * this.aspect + p.up[i] * y * k)), b = dot(p.eye, d), q = b * b - (dot(p.eye, p.eye) - r * r), t = q < 0 ? -1 : -b - Math.sqrt(q); return t < 0 ? null : unit([p.eye[0] + d[0] * t, p.eye[1] + d[1] * t, p.eye[2] + d[2] * t]); }
  _hold(g, x, y) { const r = R + this._ground(g); return { g: this._shell(x, y, r) || g, r, x, y }; }
  /** Turn the globe until `ground` is under (x, y) again. */
  _bring(ground, x, y, r) {
    for (let i = 0; i < 8; i++) {
      const g = this._shell(x, y, r); if (!g) return false; const k = cross(g, ground), s = Math.hypot(k[0], k[1], k[2]), t = Math.atan2(s, dot(g, ground)); if (t * R < this.dist * 2e-5) return true;
      if (s > 1e-15) this._roll([k[0] / s, k[1] / s, k[2] / s], t);
    }
    return true;
  }
  _near(g) { return !!g && Math.acos(clamp(dot(g, this.dir), -1, 1)) * R < this.dist * 5; } // a grip near the skyline would throw the globe

  // ---- hands ----
  grab(x, y) { this.fly = this.spin = this.pin = null; this.goal = this.dist; const g = this.hit(x, y); this._trail = []; this.grip = this._near(g) ? this._hold(g, x, y) : { g: null, x, y }; }
  drag(x, y, now) {
    const q = this.grip; if (!q) return; const was = this.dir;
    if (!q.g || !this._bring(q.g, x, y, q.r)) { const k = 2 * Math.tan(this.fov * D / 2) * this.dist / 2; this.slide(-(x - q.x) * k * this.aspect, -(y - q.y) * k); const g = this.hit(x, y); if (this._near(g)) Object.assign(q, this._hold(g, x, y)); }
    q.x = x; q.y = y; this._trail.push({ t: now, d: this.dir }); if (this._trail.length > 6) this._trail.shift(); return was !== this.dir;
  }
  /** Let go: the globe keeps the speed of the hand for a moment. */
  drop(now) {
    const l = this._trail || [], a = l[0], b = l[l.length - 1]; this.grip = this._trail = null; if (!a || a === b || now - b.t > 60) return;
    const k = cross(a.d, b.d), s = Math.hypot(k[0], k[1], k[2]), w = Math.asin(clamp(s, 0, 1)) / Math.max(1, b.t - a.t) * 1000; if (w * R > this.dist * 0.15) this.spin = { k: k.map((v) => v / s), w: Math.min(w, 2.5) };
  }
  /** factor < 1 comes closer, towards what is under (x, y). */
  zoom(factor, x = 0, y = 0) {
    this.fly = this.spin = null; if (!this.pin || Math.hypot(this.pin.x - x, this.pin.y - y) > 0.01) { const g = this.hit(x, y); this.pin = this._near(g) ? this._hold(g, x, y) : null; }
    this.goal = clamp(this.goal * factor, this.min, this.max);
  }
  rotate(az, pol = 0) { this.az += az; this.lean = 0; this.pol = clamp(this.pol + pol, 0.02, 1.48); this.pin = null; }
  /** Along the screen: metres to the right and metres ahead. */
  slide(right, ahead) {
    const f = this.frame(), a = Math.sin(this.az), b = Math.cos(this.az), v = [0, 1, 2].map((i) => f.east[i] * (b * right - a * ahead) + f.south[i] * (-a * right - b * ahead)), m = Math.hypot(v[0], v[1], v[2]); if (m < 1e-9) return;
    this.pin = this.fly = null; this._face(turn(f.up, unit(cross(f.up, v)), Math.min(m / R, 0.6)));
  }
  /** Go anywhere. ms = 0 is there at once; otherwise it climbs as high as the way is long and comes down again. */
  flyTo({ lng, lat, dist = this.dist, az = this.az, pol = this.pol, ms } = {}) {
    const to = dirOf(lng, lat), arc = Math.acos(clamp(dot(this.dir, to), -1, 1)) * R, l0 = Math.log(this.dist), l1 = Math.log(clamp(dist, this.min, this.max)), top = Math.max(l0, l1, Math.log(Math.max(this.min, Math.min(arc * 1.1, this.max))));
    if (ms === 0) return this.set({ lng, lat, dist, az, pol });
    const hump = Math.max(0, top - (l0 + l1) / 2), lg = (s) => l0 + (l1 - l0) * s + hump * 4 * s * (1 - s), N = 48, way = [0]; for (let i = 1; i <= N; i++) way.push(way[i - 1] + Math.exp(lg((i - 0.5) / N))); // ground speed follows height
    const k = cross(this.dir, to), s = Math.hypot(k[0], k[1], k[2]);
    this.pin = this.spin = null; this.fly = { t: 0, T: (ms || clamp(260 + 130 * hump * 2 + 60 * Math.abs(l1 - l0), 260, 1600)) / 1000, from: this.dir, k: s > 1e-12 ? k.map((v) => v / s) : [0, 1, 0], arc: arc / R, lg, way: way.map((v) => v / way[N]), az0: this.az, daz: Math.atan2(Math.sin(az - this.az), Math.cos(az - this.az)), p0: this.pol, dp: pol - this.pol };
    return this;
  }
  /** One step of time. True while anything still moves. */
  update(dt) {
    const f = this.fly;
    if (f) {
      f.t = Math.min(f.T, f.t + dt); const u = f.t / f.T, s = u * u * (3 - 2 * u), i = Math.min(f.way.length - 2, Math.floor(s * (f.way.length - 1))), q = s * (f.way.length - 1) - i, w = f.way[i] + (f.way[i + 1] - f.way[i]) * q;
      this._face(turn(f.from, f.k, f.arc * w)); this.dist = this.goal = Math.exp(f.lg(s)); this.az = f.az0 + f.daz * s; this.pol = f.p0 + f.dp * s; this.base = null; if (f.t >= f.T) this.fly = null; return true;
    }
    if (this.spin) { this._roll(this.spin.k, this.spin.w * dt); this.spin.w *= Math.exp(-dt * 5.5); if (this.spin.w * R < this.dist * 0.01) this.spin = null; }
    if (!this.grip) { const g = this._ground(), d = g - this.height(); this.base = Math.abs(d) < Math.max(0.02, this.dist * 1e-4) ? g : this.base + d * (1 - Math.exp(-dt * 9)); this._low = this.base !== g; }
    if (this.grip || this.pin || this.spin) this._idle = 0; else if (this.lean && (this._idle = (this._idle || 0) + dt) > 0.35) { const d = Math.abs(this.lean) < 1e-4 ? this.lean : this.lean * (1 - Math.exp(-dt * 5)); this.lean -= d; this.az -= d; }
    const l = Math.log(this.goal / this.dist);
    if (Math.abs(l) > 1e-4) { this.dist = Math.abs(l) < 2e-3 ? this.goal : this.dist * Math.exp(l * (1 - Math.exp(-dt / TAU))); if (this.pin) this._bring(this.pin.g, this.pin.x, this.pin.y, this.pin.r); } else { this.dist = this.goal; this.pin = null; }
    return !this.still;
  }
}
