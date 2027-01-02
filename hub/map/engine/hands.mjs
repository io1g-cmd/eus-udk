/* parts/earth-view/hands.mjs — how a hand works the map. One set of habits for every program that shows it.
 *
 *   mouse   wheel: closer to the pointer · edge of the window: move that way · right button: drag the ground, or click to give an
 *           order · middle button (or Alt): turn and tilt · left: pick, or a box where there is somebody to pick, else drag the ground
 *           double click: go down there
 *   touch   one finger: drag the ground · hold still, then draw: a box · tap: pick, or send those picked there
 *           two fingers: closer, turn and drag at once; both up or down together: tilt · double tap: go down there
 *
 * It asks the program only what it must: is there anybody to box here, what was tapped, what was boxed. */

const HOLD = 260, SLOP = 7, EDGE = 26;
const UI = 'button,input,select,textarea,a,[role=dialog],.panel';

export function mapHands(el, rig, o = {}) {
  const on = o.on || (() => true), boxes = o.boxes || (() => false), call = (n, ...a) => (o[n] ? o[n](...a) : undefined), now = () => performance.now();
  const P = new Map(); let mode = '', from = null, hold = 0, two = null, lastTap = null, mouse = null;
  const size = () => { const r = el.getBoundingClientRect(); return r.width ? r : { left: 0, top: 0, width: 1, height: 1 }; }, nx = (x, r = size()) => (x - r.left) / r.width * 2 - 1, ny = (y, r = size()) => 1 - (y - r.top) / r.height * 2;
  const rect = (a, x, y) => ({ x0: Math.min(a.x, x), y0: Math.min(a.y, y), x1: Math.max(a.x, x), y1: Math.max(a.y, y) });
  const grab = (x, y) => { mode = 'pan'; rig.grab(nx(x), ny(y)); el.style.cursor = 'grabbing'; }, rest = () => { if (mode === 'pan') rig.drop(now()); if (mode === 'box') call('box', null); mode = ''; clearTimeout(hold); el.style.cursor = ''; };
  const dive = (x, y) => { const g = rig.hit(nx(x), ny(y)); if (!g) return; rig.zoom(rig.dist > 2e5 ? 0.08 : 0.3, nx(x), ny(y)); };
  const mid = () => { const [a, b] = [...P.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, a: Math.atan2(b.y - a.y, b.x - a.x), ya: a.y, yb: b.y }; };

  const down = (e) => {
    if (!on()) return; const touch = e.pointerType === 'touch', x = e.clientX, y = e.clientY; try { el.setPointerCapture(e.pointerId); } catch {}
    P.set(e.pointerId, { x, y }); rig.spin = null;
    if (P.size === 2) { rest(); const m = mid(); two = { ...m, tilt: null, y0a: m.ya, y0b: m.yb }; mode = 'two'; rig.grab(nx(m.x), ny(m.y)); return; }
    if (P.size > 2) return;
    from = { x, y, t: now(), b: e.button, add: e.shiftKey || e.ctrlKey, touch, moved: false };
    if (e.button === 1 || (e.button === 0 && e.altKey)) { mode = 'turn'; e.preventDefault(); return; }
    mode = 'wait';
    if (touch && boxes()) hold = setTimeout(() => { if (mode === 'wait') { mode = 'box'; try { navigator.vibrate && navigator.vibrate(12); } catch {} call('box', rect(from, from.x, from.y)); } }, HOLD);
  };
  const move = (e) => {
    if (e.pointerType !== 'touch') mouse = e.target === el || P.size || e.target === document.documentElement || !(e.target.closest && e.target.closest(UI)) ? { x: e.clientX, y: e.clientY } : null;
    const p = P.get(e.pointerId); if (!p) return; const x = e.clientX, y = e.clientY, dx = x - p.x, dy = y - p.y; p.x = x; p.y = y;
    if (mode === 'two' && P.size === 2) {
      const m = mid(), r = size(), da = m.ya - two.y0a, db = m.yb - two.y0b, turnBy = Math.atan2(Math.sin(m.a - two.a), Math.cos(m.a - two.a));
      if (two.tilt === null && Math.max(Math.abs(da), Math.abs(db), Math.abs(m.d - two.d0 || 0)) > 12) two.tilt = da * db > 0 && Math.min(Math.abs(da), Math.abs(db)) > 8 && Math.abs(m.d / two.d - 1) < 0.04 && Math.abs(Math.cos(m.a)) > 0.7 && rig.dist < 1e6;
      if (two.tilt) rig.rotate(0, -(m.y - two.y) * 0.006);
      else { rig.dist = rig.goal = Math.min(rig.max, Math.max(rig.min, rig.dist * two.d / m.d)); if (Math.abs(turnBy) > 1e-4) { rig.az += turnBy; } rig.drag(nx(m.x, r), ny(m.y, r), now()); }
      two.x = m.x; two.y = m.y; two.d = m.d; two.a = m.a; return;
    }
    if (!from) return; if (!from.moved && Math.hypot(x - from.x, y - from.y) > (from.touch ? SLOP + 3 : SLOP - 2)) from.moved = true;
    if (mode === 'wait' && from.moved) { clearTimeout(hold); if (!from.touch && from.b === 0 && boxes()) mode = 'box'; else grab(from.x, from.y); }
    if (mode === 'turn') rig.rotate(-dx * 0.005, -dy * 0.005); else if (mode === 'pan') rig.drag(nx(x), ny(y), now()); else if (mode === 'box') call('box', rect(from, x, y));
  };
  const up = (e) => {
    if (!P.delete(e.pointerId)) return; const x = e.clientX, y = e.clientY;
    if (mode === 'two') { rig.drop(now()); mode = ''; two = null; if (P.size === 1) { const [q] = P.values(); from = { ...q, t: 0, b: 0, touch: true, moved: true }; grab(q.x, q.y); } return; }
    const f = from, m = mode; if (m === 'box' && f) { const r = rect(f, x, y); rest(); if (r.x1 - r.x0 > 4 || r.y1 - r.y0 > 4) call('pick', r, f.add); from = null; return; }
    rest(); from = null; if (!f || m !== 'wait' || e.type === 'pointercancel') return;
    if (f.b === 2) return void call('order', x, y);
    const twice = lastTap && now() - lastTap.t < 300 && Math.hypot(x - lastTap.x, y - lastTap.y) < 24; lastTap = twice ? null : { x, y, t: now() };
    if (twice) dive(x, y); else call('tap', x, y, { add: f.add, touch: f.touch });
  };
  const wheel = (e) => { if (!on()) return; e.preventDefault(); const d = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY; rig.zoom(Math.exp(Math.max(-240, Math.min(240, d)) * 0.0019), nx(e.clientX), ny(e.clientY)); };
  const off = () => { mouse = null; }, menu = (e) => { if (on()) e.preventDefault(); };
  el.addEventListener('pointerdown', down); addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); el.addEventListener('wheel', wheel, { passive: false }); el.addEventListener('contextmenu', menu); document.documentElement.addEventListener('pointerleave', off); addEventListener('blur', off);
  return {
    /** Each frame: a mouse resting on the rim of the window moves the map that way, faster the nearer the rim. */
    edge(dt) {
      if (!mouse || P.size || !on()) return; const r = size(), q = (v, a, b) => (v < a + EDGE ? -Math.min(1, (a + EDGE - v) / EDGE) : v > b - EDGE ? Math.min(1, (v - b + EDGE) / EDGE) : 0), x = q(mouse.x, r.left, r.left + r.width), y = q(mouse.y, r.top, r.top + r.height); if (!x && !y) return;
      const k = rig.dist * 1.15 * dt; rig.slide(x * Math.abs(x) * k, -y * Math.abs(y) * k);
    },
    get mode() { return mode; },
    destroy() { clearTimeout(hold); el.removeEventListener('pointerdown', down); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); el.removeEventListener('wheel', wheel); el.removeEventListener('contextmenu', menu); document.documentElement.removeEventListener('pointerleave', off); removeEventListener('blur', off); },
  };
}
