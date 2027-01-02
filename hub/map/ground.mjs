/* hub/map/ground.mjs — pictures of the ground (streets, satellite, an old map, a city of a game) laid on the real terrain.
 * Any source of square Web-Mercator pictures will do: give({ z, x, y }) → { bytes, mime }. They are drawn after the planet,
 * against a depth of their own, so nothing of it shows through; camera, hands, picking and labels stay the same ones. */
import { lngLatAltToECEF, v3Dot } from './engine/planet-math.mjs';

const R = 6371000, KEEP = 220, LOADS = 8, D = Math.PI / 180;
const latOf = (y, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / D;

export function createGround(THREE, elevationAt, changed) {
  const scene = new THREE.Scene(), tiles = new Map(), frustum = new THREE.Frustum(), vp = new THREE.Matrix4(), ball = new THREE.Sphere();
  let src = null, gen = 0, busy = 0, want = [], opacity = 1, dirty = false;

  function shape(z, x, y) {
    const n = 2 ** z, N = z < 3 ? 16 : z < 8 ? 10 : 8, pos = new Float32Array((N + 1) ** 2 * 3), uv = new Float32Array((N + 1) ** 2 * 2), idx = [];
    const at = (i, j, up) => lngLatAltToECEF((x + i / N) / n * 360 - 180, latOf(y + j / N, n), up), anchor = at(N / 2, N / 2, 0);
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++, k++) {
      const lng = (x + i / N) / n * 360 - 180, lat = latOf(y + j / N, n), p = lngLatAltToECEF(lng, lat, z >= 8 ? elevationAt(lng, lat) : 0);
      pos[k * 3] = p[0] - anchor[0]; pos[k * 3 + 1] = p[1] - anchor[1]; pos[k * 3 + 2] = p[2] - anchor[2]; uv[k * 2] = i / N; uv[k * 2 + 1] = 1 - j / N;
      if (i < N && j < N) idx.push(k, k + N + 1, k + 1, k + 1, k + N + 1, k + N + 2);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    return { g, anchor, uv: uv.slice() };
  }
  const box = new Map();
  /** Middle and reach of a square, once. */
  function reach(z, x, y) {
    const k = z + '/' + x + '/' + y; let b = box.get(k); if (b) return b;
    const n = 2 ** z, c = lngLatAltToECEF((x + .5) / n * 360 - 180, latOf(y + .5, n), 0), q = lngLatAltToECEF(x / n * 360 - 180, latOf(y, n), 0), s = lngLatAltToECEF((x + 1) / n * 360 - 180, latOf(y + 1, n), 0), far = (a) => Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]);
    b = { c, r: Math.max(far(q), far(s)), side: 2 * Math.PI * R * Math.cos(latOf(y + .5, n) * D) / n }; if (box.size > 6000) box.clear(); box.set(k, b); return b;
  }
  async function load(t) {
    busy++; t.state = 1; const g0 = gen;
    try {
      const r = await src.give({ z: t.z, x: t.x, y: t.y }), img = await createImageBitmap(new Blob([r.bytes], { type: r.mime || 'image/png' }), { imageOrientation: 'flipY' });
      if (g0 !== gen) { img.close(); return; }
      const tex = new THREE.Texture(img); tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.needsUpdate = true;
      t.tex = tex; t.state = 2; dirty = true;
    } catch { if (g0 === gen) { t.state = 3; t.again = Date.now() + 8000; } }
    finally { busy--; if (g0 === gen) { next(); changed(); } }
  }
  function next() { while (busy < LOADS && want.length) { const t = want.shift(); if (t.state === 0 || (t.state === 3 && Date.now() > t.again)) load(t); } }
  const tile = (z, x, y) => { const k = z + '/' + x + '/' + y; let t = tiles.get(k); if (!t) tiles.set(k, t = { k, z, x, y, state: 0, used: 0, again: 0 }); return t; };
  /** Each square has a body of its own; until its picture is here it wears its part of the nearest one above. */
  function wear(t) {
    let q = t; while (q && !q.tex) q = q.z ? tiles.get((q.z - 1) + '/' + (q.x >> 1) + '/' + (q.y >> 1)) || { z: q.z - 1, x: q.x >> 1, y: q.y >> 1 } : null;
    if (!q) return false; q.used = t.used;
    if (!t.mesh) { const s = shape(t.z, t.x, t.y); t.anchor = s.anchor; t.uv = s.uv; t.mesh = new THREE.Mesh(s.g, new THREE.MeshBasicMaterial({ toneMapped: false, transparent: opacity < 1, opacity })); t.mesh.frustumCulled = false; t.mesh.renderOrder = -1; scene.add(t.mesh); }
    if (t.worn !== q) {
      const k = 2 ** (t.z - q.z), ox = (t.x - q.x * k) / k, oy = 1 - (t.y - q.y * k + 1) / k, a = t.mesh.geometry.attributes.uv; for (let i = 0; i < a.count; i++) a.setXY(i, ox + t.uv[i * 2] / k, oy + t.uv[i * 2 + 1] / k); a.needsUpdate = true;
      const fresh = !t.mesh.material.map; t.mesh.material.map = q.tex; if (fresh) t.mesh.material.needsUpdate = true; t.worn = q;
    }
    return true;
  }
  function drop(t) { if (t.mesh) { scene.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.dispose(); } if (t.tex) { for (const o of tiles.values()) if (o.worn === t) o.worn = null; t.tex.image.close(); t.tex.dispose(); } tiles.delete(t.k); }

  return {
    scene,
    get on() { return !!src; }, get dirty() { return dirty; }, get loading() { return busy + want.length; }, get by() { return src ? src.by : ''; },
    set(s, o = {}) { gen++; busy = 0; want = []; for (const t of [...tiles.values()]) drop(t); src = s || null; opacity = o.opacity ?? 1; dirty = true; },
    opacity(v) { opacity = v; for (const t of tiles.values()) if (t.mesh) { t.mesh.material.opacity = v; t.mesh.material.transparent = v < 1; t.mesh.material.needsUpdate = true; } dirty = true; },
    /** Which squares the eye needs now, nearest first; where one is still on its way, the one above it stands in. */
    frame(cam, eye, height, now = performance.now()) {
      if (!src) return; dirty = false;
      cam.updateMatrixWorld(); frustum.setFromProjectionMatrix(vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      const px = 2 * Math.tan(cam.fov * D / 2) / height, e2 = Math.hypot(...eye), lim = Math.acos(Math.min(1, R / e2)), need = [], top = Math.min(src.max ?? 19, 20);
      const see = (z, x, y) => {
        const b = reach(z, x, y), v = [b.c[0] - eye[0], b.c[1] - eye[1], b.c[2] - eye[2]], d = Math.max(1, Math.hypot(...v) - b.r);
        if (z > 1 && Math.acos(Math.max(-1, Math.min(1, v3Dot(b.c, eye) / (Math.hypot(...b.c) * e2)))) > lim + b.r / R + .06) return;
        ball.center.set(v[0], v[1], v[2]); ball.radius = b.r + 9000 / (z > 9 ? 4 : 1); if (z > 1 && !frustum.intersectsSphere(ball)) return;
        need.push({ z, x, y, d, big: z < 2 ? Infinity : z < top ? b.side / (d * px) : 0 });
      };
      // the coarsest square in sight is split first, so detail is spread over the whole view
      for (see(0, 0, 0); need.length < 120;) { let k = -1, m = 420; for (let i = 0; i < need.length; i++) if (need[i].big > m) { m = need[i].big; k = i; } if (k < 0) break; const [q] = need.splice(k, 1); for (let i = 0; i < 4; i++) see(q.z + 1, q.x * 2 + (i & 1), q.y * 2 + (i >> 1)); }
      need.sort((a, b) => a.d - b.d);
      for (const t of tiles.values()) if (t.mesh) t.mesh.visible = false;
      want = [];
      for (const { z, x, y } of need) {
        const t = tile(z, x, y); t.used = now; if (t.state !== 2 && t.state !== 1) want.push(t);
        if (wear(t)) t.mesh.visible = true;
      }
      for (const t of tiles.values()) if (t.mesh && t.mesh.visible) t.mesh.position.set(t.anchor[0] - eye[0], t.anchor[1] - eye[1], t.anchor[2] - eye[2]);
      if (tiles.size > KEEP) { const old = [...tiles.values()].filter((t) => t.used !== now && t.state !== 1).sort((a, b) => a.used - b.used); for (const t of old.slice(0, tiles.size - KEEP)) drop(t); }
      next();
    },
    destroy() { this.set(null); },
  };
}
