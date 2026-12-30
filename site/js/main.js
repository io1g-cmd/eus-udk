(() => {
  const canvas = document.getElementById("light-canvas");
  if (!canvas) return;

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;

  const colors = [
    { c: "126,200,255", role: "true" },
    { c: "226,168,106", role: "false" },
    { c: "197,107,138", role: "broker" },
    { c: "143,208,168", role: "trust" },
    { c: "215,228,255", role: "beam" },
    { c: "90,140,220", role: "navy" },
  ];

  let beams = [];
  let raf = 0;
  let w = 0;
  let h = 0;
  let dpr = 1;

  function resize() {
    const stage = canvas.parentElement;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(320, rect.width);
    h = Math.max(280, rect.height);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed();
  }

  function seed() {
    const n = Math.max(10, Math.floor(w / 90));
    beams = Array.from({ length: n }, (_, i) => {
      const pal = colors[i % colors.length];
      return {
        x: Math.random() * w,
        y: h * (0.15 + Math.random() * 0.55),
        len: 80 + Math.random() * (h * 0.45),
        width: 1.2 + Math.random() * 2.4,
        angle: (-Math.PI / 2) + (Math.random() - 0.5) * 0.55,
        speed: 0.15 + Math.random() * 0.35,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.12 + Math.random() * 0.28,
        rgb: pal.c,
      };
    });
  }

  function draw(t) {
    ctx.clearRect(0, 0, w, h);

    // soft floor glow — darkness yielding
    const g = ctx.createRadialGradient(w * 0.5, h * 0.92, 10, w * 0.5, h * 0.92, w * 0.55);
    g.addColorStop(0, "rgba(215,228,255,0.07)");
    g.addColorStop(1, "rgba(7,8,10,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    for (const b of beams) {
      const flicker = reduce ? 1 : 0.75 + 0.25 * Math.sin(t * 0.0015 + b.phase);
      const x2 = b.x + Math.cos(b.angle) * b.len;
      const y2 = b.y + Math.sin(b.angle) * b.len;

      const grad = ctx.createLinearGradient(b.x, b.y, x2, y2);
      grad.addColorStop(0, `rgba(${b.rgb},${b.alpha * flicker})`);
      grad.addColorStop(0.55, `rgba(${b.rgb},${b.alpha * 0.35 * flicker})`);
      grad.addColorStop(1, `rgba(${b.rgb},0)`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = b.width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // source mote
      ctx.beginPath();
      ctx.fillStyle = `rgba(${b.rgb},${0.45 * flicker})`;
      ctx.arc(b.x, b.y, 1.6 + b.width * 0.4, 0, Math.PI * 2);
      ctx.fill();

      if (!reduce) {
        b.y += Math.sin(t * 0.0008 + b.phase) * b.speed * 0.15;
        b.x += Math.cos(t * 0.0005 + b.phase) * b.speed * 0.12;
        if (b.x < -40) b.x = w + 20;
        if (b.x > w + 40) b.x = -20;
        if (b.y < 0) b.y = h * 0.6;
        if (b.y > h) b.y = h * 0.1;
      }
    }

    if (!reduce) raf = requestAnimationFrame(draw);
  }

  const ro = new ResizeObserver(() => {
    resize();
    if (reduce) draw(0);
  });
  ro.observe(canvas.parentElement);
  resize();
  raf = requestAnimationFrame(draw);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
    } else if (!reduce) {
      raf = requestAnimationFrame(draw);
    }
  });
})();

/* Two flashlight throws. Image-space aims, projected through object-fit.
   Redraw on resize, and on each frame only while the entrance rise is running,
   so the beams stay on the lens axis for the whole move. No idle loop. */
(() => {
  const canvas = document.getElementById("hero-beams");
  const img = document.querySelector(".hero__kv");
  const hero = canvas && canvas.closest(".hero");
  if (!canvas || !img || !hero) return;

  const ctx = canvas.getContext("2d", { alpha: true });
  const layer = document.createElement("canvas");
  const lctx = layer.getContext("2d", { alpha: true });
  if (!ctx || !lctx) return;

  // Aperture centers (lens glass, not the specular hotspot) and throw. Image pixels, y down.
  const lamps = [
    { x: 80.5, y: 458, dx: -0.441, dy: -0.898, len: 700 },
    { x: 781.5, y: 188, dx: 0.431, dy: -0.902, len: 480 },
  ];

  let queued = 0;

  function schedule() {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      draw();
    });
  }

  function fit() {
    const box = img.getBoundingClientRect();
    const host = hero.getBoundingClientRect();
    const nw = img.naturalWidth || 864;
    const nh = img.naturalHeight || 1049;
    if (!nw || !nh || box.width < 2 || host.width < 2) return null;
    const scale = Math.min(box.width / nw, box.height / nh);
    const dw = nw * scale;
    const dh = nh * scale;
    return {
      scale,
      left: box.left - host.left + (box.width - dw),
      top: box.top - host.top + (box.height - dh),
      w: host.width,
      h: host.height,
    };
  }

  function beam(dpr, x, y, ang, len, spread, alpha) {
    const hw = Math.tan(spread) * len;
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, layer.width, layer.height);
    lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lctx.save();
    lctx.translate(x, y);
    lctx.rotate(ang);
    lctx.beginPath();
    lctx.moveTo(0, 0);
    lctx.lineTo(len, hw);
    lctx.lineTo(len, -hw);
    lctx.closePath();
    lctx.clip();
    const along = lctx.createLinearGradient(0, 0, len, 0);
    along.addColorStop(0, `rgba(246,248,255,${alpha})`);
    along.addColorStop(0.1, `rgba(230,238,255,${alpha * 0.55})`);
    along.addColorStop(0.38, `rgba(206,220,250,${alpha * 0.14})`);
    along.addColorStop(1, "rgba(190,208,245,0)");
    lctx.fillStyle = along;
    lctx.fillRect(0, -hw, len, hw * 2);
    lctx.globalCompositeOperation = "destination-in";
    const side = lctx.createLinearGradient(0, -hw, 0, hw);
    side.addColorStop(0, "rgba(0,0,0,0)");
    side.addColorStop(0.4, "rgba(0,0,0,1)");
    side.addColorStop(0.6, "rgba(0,0,0,1)");
    side.addColorStop(1, "rgba(0,0,0,0)");
    lctx.fillStyle = side;
    lctx.fillRect(0, -hw, len, hw * 2);
    lctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw() {
    const f = fit();
    if (!f) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.floor(f.w * dpr));
    const ph = Math.max(1, Math.floor(f.h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      layer.width = pw;
      layer.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, f.w, f.h);
    for (const lamp of lamps) {
      const x = f.left + lamp.x * f.scale;
      const y = f.top + lamp.y * f.scale;
      const ang = Math.atan2(lamp.dy, lamp.dx);
      const len = lamp.len * f.scale;
      beam(dpr, x, y, ang, len, 0.2, 0.16);
      beam(dpr, x, y, ang, len * 0.82, 0.065, 0.42);
      const bloom = 14 * f.scale;
      const rad = ctx.createRadialGradient(x, y, 0, x, y, bloom);
      rad.addColorStop(0, "rgba(250,252,255,0.55)");
      rad.addColorStop(0.4, "rgba(220,230,255,0.14)");
      rad.addColorStop(1, "rgba(220,230,255,0)");
      ctx.fillStyle = rad;
      ctx.beginPath();
      ctx.arc(x, y, bloom, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const watch = new ResizeObserver(schedule);
  watch.observe(hero);
  watch.observe(img);
  window.addEventListener("orientationchange", schedule);

  const tableau = img.closest(".hero__tableau");
  let follow = 0;

  function riseRunning() {
    if (!tableau || typeof tableau.getAnimations !== "function") return false;
    return tableau.getAnimations().some((anim) => anim.playState === "running");
  }

  function followRise() {
    schedule();
    if (follow) return;
    if (!riseRunning()) return;
    const step = () => {
      schedule();
      follow = riseRunning() ? requestAnimationFrame(step) : 0;
    };
    follow = requestAnimationFrame(step);
  }

  if (tableau) {
    tableau.addEventListener("animationstart", followRise);
    tableau.addEventListener("animationend", schedule);
    tableau.addEventListener("animationcancel", schedule);
  }
  img.addEventListener("load", followRise);
  if (img.complete) followRise();
})();

(() => {
  const open = document.getElementById("enter-eus");
  const dialog = document.getElementById("enter-warn");
  const stay = document.getElementById("enter-stay");
  if (!open || !dialog || typeof dialog.showModal !== "function") return;
  open.addEventListener("click", (event) => {
    event.preventDefault();
    if (!dialog.open) dialog.showModal();
  });
  if (stay) stay.addEventListener("click", () => dialog.close());
})();
