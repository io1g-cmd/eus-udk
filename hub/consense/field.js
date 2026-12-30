// hub/consense/field — two pictures drawn from bond.view, used by any screen that wants them.
//   sky   me at the centre, one star per bond; nearer = longer known, bigger = more room,
//         amber = mine to send, teal = theirs, dashed = resting, cracked = faded
//   time  the same total over 40 days, a year, a lifetime (dashed = what steady days lead to)
// Nothing here decides anything and nothing is drawn while nothing moves.
LT.registerApp("consense/field", function (kernel, LT, target) {
  const RIPE = 40, LIFE = 43830, DAY = 86400000;
  const limitAt = (n) => n * Math.min(1, n / RIPE) * (1 + n / LIFE);
  const calm = () => document.documentElement.getAttribute("data-lt-motion") === "reduce";

  /** A canvas that follows its box and theme and repaints only when asked. draw(g,w,h,t,ink) → still moving? */
  function stage(host, draw) {
    const cv = document.createElement("canvas");
    cv.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
    cv.setAttribute("role", "img");
    host.appendChild(cv);
    let raf = 0, ink = null;
    const css = (n, d) => getComputedStyle(host).getPropertyValue(n).trim() || d;
    const read = () => { ink = { text: css("--lt-text", "#1c1f24"), muted: css("--lt-muted", "#5c6570"), line: css("--lt-border", "#dadce0"), card: css("--lt-surface", "#fff"), bad: css("--lt-danger", "#d93025"), accent: css("--lt-accent", "#1a73e8"), font: css("--lt-font", "sans-serif") }; };
    const frame = (t) => {
      raf = 0;
      const w = host.clientWidth, h = host.clientHeight, z = Math.min(3, window.devicePixelRatio || 1);
      if (!w || !h) return;
      if (cv.width !== Math.round(w * z) || cv.height !== Math.round(h * z)) { cv.width = Math.round(w * z); cv.height = Math.round(h * z); }
      const g = cv.getContext("2d");
      g.setTransform(z, 0, 0, z, 0, 0);
      g.clearRect(0, 0, w, h);
      if (draw(g, w, h, t, ink || (read(), ink))) paint();
    };
    const paint = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const ro = new ResizeObserver(paint), mo = new MutationObserver(() => { ink = null; paint(); });
    ro.observe(host); mo.observe(document.documentElement, { attributes: true });
    paint();
    return { cv, paint, close() { cancelAnimationFrame(raf); raf = -1; ro.disconnect(); mo.disconnect(); cv.remove(); } };
  }

  /** o: { kit, name(b), onPick(pub), max } → { set(view), pick(pub), spark(flow), close } */
  function sky(host, o) {
    const { IN, OUT, hue } = o.kit;
    let view = { bonds: [] }, picked = "", stars = [], sparks = [];
    function place(w, h) {
      const cap = o.max || Math.round(Math.min(72, w * h / 5200));
      const top = [...view.bonds].sort((a, b) => (b.limit - a.limit) || (a.pub < b.pub ? -1 : 1)).slice(0, Math.max(8, cap)).sort((a, b) => (a.pub < b.pub ? -1 : 1));
      const top0 = o.inset || 0, cx = w / 2, cy = (h + top0) / 2, rx = Math.max(50, w / 2 - 40), ry = Math.max(50, (h - top0) / 2 - 34), big = Math.max(1, ...top.map((b) => b.limit));
      stars = top.map((b, i) => {
        const age = Math.min(1, Math.log1p(b.n) / Math.log1p(3650)), a = -Math.PI / 2 + (i + 0.5) * (Math.PI * 2 / top.length);
        const d = Math.min(1, 0.46 + (o.spread || 0) + 0.46 * (1 - age) + (top.length > 16 ? (i % 3) * 0.17 - 0.06 : 0));
        return { b, x: cx + Math.cos(a) * rx * d, y: cy + Math.sin(a) * ry * d, r: (7 + 13 * Math.sqrt(b.limit / big)) * Math.min(1, Math.max(0.55, Math.sqrt(24 / top.length))) };
      });
      return { cx, cy };
    }
    const S = stage(host, (g, w, h, t, ink) => {
      const { cx, cy } = place(w, h), most = Math.max(1, ...stars.map((s) => s.b.rooms.out + s.b.rooms.in));
      for (const f of [1 / 3, 2 / 3, 1]) { g.strokeStyle = ink.line; g.globalAlpha = 0.5; g.lineWidth = 1; g.beginPath(); g.ellipse(cx, cy, (w / 2 - 28) * f, ((h - (o.inset || 0)) / 2 - 22) * f, 0, 0, 7); g.stroke(); }
      g.lineCap = "round";
      for (const s of stars) {
        const b = s.b, still = b.state === "faded" || b.state === "paused", all = Math.max(1, b.rooms.out + b.rooms.in), k = b.rooms.out / all;
        g.globalAlpha = picked && b.pub !== picked ? 0.22 : still ? 0.4 : b.state === "live" ? 1 : 0.65;
        if (still) { g.setLineDash(b.state === "faded" ? [2, 7] : [8, 7]); g.strokeStyle = ink.muted; g.lineWidth = 1.5; g.beginPath(); g.moveTo(cx, cy); g.lineTo(s.x, s.y); g.stroke(); g.setLineDash([]); continue; }
        const mx = cx + (s.x - cx) * k, my = cy + (s.y - cy) * k;
        g.lineWidth = 1.5 + 5 * Math.sqrt(all / most);
        g.strokeStyle = OUT; g.beginPath(); g.moveTo(cx, cy); g.lineTo(mx, my); g.stroke();
        g.strokeStyle = IN; g.beginPath(); g.moveTo(mx, my); g.lineTo(s.x, s.y); g.stroke();
      }
      sparks = sparks.filter((p) => t - p.t0 < 850);
      for (const p of sparks) {
        const s = stars.find((q) => q.b.pub === p.pub); if (!s) continue;
        const e = 1 - (1 - Math.min(1, Math.max(0, t - p.t0) / 800)) ** 3, k = p.dir === "out" ? e : 1 - e;
        g.globalAlpha = 1; g.fillStyle = p.dir === "out" ? OUT : IN; g.beginPath(); g.arc(cx + (s.x - cx) * k, cy + (s.y - cy) * k, 6, 0, 7); g.fill();
      }
      const boxes = [], named = new Set();
      for (const s of [...stars].sort((a, b) => (b.b.pub === picked) - (a.b.pub === picked) || b.b.limit - a.b.limit)) {
        const q = { x: s.x, y: s.y + s.r + 16 };
        if (s.b.pub !== picked && (boxes.some((z) => Math.abs(z.x - q.x) < 60 && Math.abs(z.y - q.y) < 16) || stars.some((z) => z !== s && Math.hypot(z.x - q.x, (z.y - q.y) * 1.3) < z.r + 16))) continue;
        boxes.push(q); named.add(s.b.pub);
      }
      for (const s of stars) {
        const b = s.b, faded = b.state === "faded";
        g.globalAlpha = picked && b.pub !== picked ? 0.35 : 1;
        g.fillStyle = ink.card; g.beginPath(); g.arc(s.x, s.y, s.r + 4, 0, 7); g.fill();
        g.lineWidth = 2.5; g.strokeStyle = ink.line; g.beginPath(); g.arc(s.x, s.y, s.r + 2, 0, 7); g.stroke();
        if (!faded) { g.strokeStyle = IN; g.beginPath(); g.arc(s.x, s.y, s.r + 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, b.n / RIPE)); g.stroke(); }
        g.fillStyle = faded ? ink.line : `hsl(${hue(b.pub)} 42% 47%)`; g.beginPath(); g.arc(s.x, s.y, s.r - 1, 0, 7); g.fill();
        if (faded) { const r = s.r; g.strokeStyle = ink.bad; g.lineWidth = 2; g.beginPath(); g.moveTo(s.x - r * .2, s.y - r); g.lineTo(s.x + r * .25, s.y - r * .2); g.lineTo(s.x - r * .25, s.y + r * .2); g.lineTo(s.x + r * .2, s.y + r); g.stroke(); }
        else if (b.state === "live") { g.fillStyle = "#fff"; g.beginPath(); g.arc(s.x, s.y, Math.max(2, s.r * .22), 0, 7); g.fill(); }
        if (named.has(b.pub)) { g.fillStyle = b.pub === picked ? ink.text : ink.muted; g.font = "600 12px " + ink.font; g.textAlign = "center"; g.fillText([...String(o.name(b))].slice(0, 12).join(""), Math.max(34, Math.min(w - 34, s.x)), s.y + s.r + 20); }
      }
      g.globalAlpha = 1;
      g.fillStyle = ink.text; g.beginPath(); g.arc(cx, cy, 16, 0, 7); g.fill();
      g.fillStyle = ink.card; g.beginPath(); g.arc(cx, cy, 5.5, 0, 7); g.fill();
      return sparks.length > 0;
    });
    S.cv.style.cursor = "pointer";
    S.cv.onclick = (e) => {
      const r = S.cv.getBoundingClientRect(), x = (e.clientX - r.left) * host.clientWidth / r.width, y = (e.clientY - r.top) * host.clientHeight / r.height;
      const s = stars.map((q) => ({ q, d: Math.hypot(q.x - x, q.y - y) })).sort((a, b) => a.d - b.d)[0];
      o.onPick(s && s.d < Math.max(24, s.q.r + 10) ? s.q.b.pub : "");
    };
    return {
      set(v) { view = v; S.cv.setAttribute("aria-label", v.bonds.length + " · " + o.kit.fmt(v.free)); S.paint(); },
      pick(pub) { picked = pub || ""; S.paint(); },
      spark(f) { if (!calm()) { sparks.push({ pub: f.pub, dir: f.dir, t0: performance.now() }); S.paint(); } },
      stars: () => stars.map((s) => ({ pub: s.b.pub, x: s.x, y: s.y, r: s.r })),
      close: S.close,
    };
  }

  /** o: { kit, slim } → { set(view, pub), span(days), close }. pub narrows it to one bond. */
  function time(host, o) {
    const { IN, fmt } = o.kit;
    let view = null, pub = "", span = RIPE;
    const S = stage(host, (g, w, h, t, ink) => {
      if (!view) return false;
      const b = pub && view.bonds.find((x) => x.pub === pub), today = Math.floor(view.now / DAY), pad = o.slim ? 4 : 16, foot = o.slim ? 4 : 22;
      const lim = (x, n) => Math.min(x.cap, limitAt(n) * 1e6), back = b ? Math.min(b.n, span) : 0;
      const past = b ? Array.from({ length: Math.min(200, back) + 1 }, (_, i) => { const d = back - back * i / Math.max(1, Math.min(200, back)); return { day: today - d, v: lim(b, b.n - d) }; })
        : view.series.map((p) => ({ day: p.day, v: p.free })).filter((p) => p.day >= today - span);
      const ahead = Math.max(4, Math.round(span * (span === LIFE ? 0.8 : 0.35))), live = view.bonds.filter((x) => x.state !== "faded" && x.state !== "paused");
      const from = span === LIFE ? Math.min(today - 1, past.length ? past[0].day : today - 1) : today - span, to = today + ahead;
      const grow = (d) => (b ? lim(b, b.n + d) : view.free + live.reduce((s, x) => s + lim(x, x.n + d) - lim(x, x.n), 0));
      const fut = Array.from({ length: 31 }, (_, i) => ({ day: today + ahead * i / 30, v: grow(ahead * i / 30) }));
      const all = [...past, ...fut].map((p) => p.v), low = Math.min(...all), hi = Math.max(1, ...all) * 1.02, lo = span === LIFE ? 0 : Math.max(0, low - (hi - low) * 0.6);
      const X = (d) => pad + (w - pad * 2) * (d - from) / Math.max(1, to - from), top = o.slim ? 4 : 38, Y = (v) => h - foot - (h - foot - top) * (v - lo) / Math.max(1, hi - lo), col = b ? IN : ink.accent;
      if (past.length) {
        g.beginPath(); past.forEach((p, i) => (i ? g.lineTo(X(p.day), Y(p.v)) : g.moveTo(X(p.day), Y(p.v))));
        g.strokeStyle = col; g.lineWidth = 2.5; g.lineJoin = "round"; g.stroke();
        g.lineTo(X(past[past.length - 1].day), h - foot); g.lineTo(X(past[0].day), h - foot); g.closePath();
        g.globalAlpha = 0.13; g.fillStyle = col; g.fill(); g.globalAlpha = 1;
      }
      g.setLineDash([3, 6]); g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); fut.forEach((p, i) => (i ? g.lineTo(X(p.day), Y(p.v)) : g.moveTo(X(p.day), Y(p.v)))); g.stroke(); g.setLineDash([]);
      g.fillStyle = col; g.beginPath(); g.arc(X(today), Y(fut[0].v), 4.5, 0, 7); g.fill();
      if (!o.slim) {
        const last = fut[30];
        g.font = "600 12px " + ink.font; g.fillStyle = ink.muted; g.textAlign = "right";
        g.fillText(fmt(last.v), w - pad, Math.min(h - 30, Y(last.v) + 18));
        g.fillText("+" + (span === LIFE ? Math.round(ahead / 365.25) + "y" : ahead + "d"), w - pad, h - 6);
        S.cv.setAttribute("aria-label", fmt(fut[0].v) + " → " + fmt(last.v));
      }
      return false;
    });
    return { set(v, p) { view = v; pub = p || ""; S.paint(); }, span(n) { span = n; S.paint(); }, close: S.close };
  }
  return { title: "Field", sky, time, RIPE, LIFE };
});
