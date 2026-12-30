// sys/theme.js — design tokens plus this browser's appearance and accessibility.
// Everything here is the screen, not the signer: it stays in localStorage (lt-chrome) and
// never enters a signed config part. Size uses one obvious path everywhere: CSS zoom with
// width/height compensation. A host that cannot do that (e.g. a WebView) may advertise
// capability "chrome.zoom" and own the geometry; EUS then only sets --lt-zoom. Host a11y
// pushes already-normalized sys bits (textScale number, bold, …) — no vendor maps here.
// Resolved choices land as data-lt-* on <html>, here and in every app frame.
(function __lt_sys_theme(){
  const CSS = `
:root{
  --lt-bg:#eef1f4;
  --lt-surface:#ffffff;
  --lt-surface-2:#f7f8fa;
  --lt-bar:#e4e7ec;
  --lt-bar-edge:#c9ced6;
  --lt-text:#1c1f24;
  --lt-muted:#5c6570;
  --lt-faint:#8b939e;
  --lt-accent:#1a73e8;
  --lt-accent-hover:#1557b0;
  --lt-accent-soft:#e8f0fe;
  --lt-ok:#1e8e3e;
  --lt-warn:#e37400;
  --lt-danger:#d93025;
  --lt-border:#dadce0;
  --lt-shadow:0 4px 16px rgba(28,31,36,.12);
  --lt-radius:8px;
  --lt-font: "Segoe UI", system-ui, -apple-system, sans-serif;
  --lt-mono: ui-monospace, "Cascadia Mono", Consolas, monospace;
  --lt-zoom:1;
  --lt-focus:#1a73e8;
  --lt-sat:env(safe-area-inset-top,0px);
  --lt-sab:env(safe-area-inset-bottom,0px);
  --lt-sal:env(safe-area-inset-left,0px);
  --lt-sar:env(safe-area-inset-right,0px);
  --lt-bar-h:calc(44px + var(--lt-sab));
  color-scheme:light;
}
:root[data-lt-theme=dark]{
  --lt-bg:#111317;--lt-surface:#1b1e23;--lt-surface-2:#23272e;--lt-bar:#16191d;--lt-bar-edge:#2c3139;
  --lt-text:#e8eaed;--lt-muted:#9aa0a6;--lt-faint:#6f757c;--lt-accent:#8ab4f8;--lt-accent-hover:#aecbfa;--lt-accent-soft:#1f2c42;
  --lt-ok:#81c995;--lt-warn:#fdd663;--lt-danger:#f28b82;--lt-border:#30353d;--lt-shadow:0 4px 18px rgba(0,0,0,.5);--lt-focus:#8ab4f8;
  color-scheme:dark;
}
:root[data-lt-contrast=more]{--lt-muted:#33383f;--lt-faint:#4a5058;--lt-border:#7a828c;--lt-accent:#0b57d0;--lt-focus:#0b57d0}
:root[data-lt-theme=dark][data-lt-contrast=more]{--lt-text:#fff;--lt-muted:#d0d4d9;--lt-faint:#b3b8be;--lt-border:#8a929c;--lt-accent:#a8c7fa;--lt-focus:#fff}
/* Size geometry is applied in JS (CSS zoom, or host chrome.zoom). Keep the root a normal box. */
html{
  overflow:hidden;
  overscroll-behavior:none;
  -webkit-text-size-adjust:100%;
  text-size-adjust:100%;
}
html,body{background:var(--lt-bg);color:var(--lt-text);font-family:var(--lt-font);overscroll-behavior:none}
body{height:100%;overflow:auto}
button,input,textarea,select{font:inherit;touch-action:manipulation}
:focus-visible{outline:2px solid var(--lt-focus);outline-offset:2px}
:root[data-lt-input=pad] :focus,:root[data-lt-focus=on] :focus{outline:3px solid var(--lt-focus)!important;outline-offset:2px!important;box-shadow:0 0 0 6px color-mix(in srgb,var(--lt-focus) 25%,transparent)!important}
:root[data-lt-motion=reduce] *,:root[data-lt-motion=reduce] *::before,:root[data-lt-motion=reduce] *::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}
:root[data-lt-bold=on] body,:root[data-lt-bold=on] button,:root[data-lt-bold=on] input,:root[data-lt-bold=on] select,:root[data-lt-bold=on] textarea{font-weight:600}
:root[data-lt-targets=on] button,:root[data-lt-targets=on] [role=button],:root[data-lt-targets=on] select,:root[data-lt-targets=on] input[type=checkbox],:root[data-lt-targets=on] input[type=radio]{min-height:44px;min-width:44px}
:root[data-lt-targets=on] input[type=checkbox],:root[data-lt-targets=on] input[type=radio]{min-height:24px;min-width:24px}
:root[data-lt-links=on] a{text-decoration:underline!important;text-underline-offset:2px}
:root[data-lt-links=on] button{box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 35%,transparent)}
`;

  const KEY = "lt-chrome";
  // One size track. Phone starts a step larger; the paint path is the same CSS zoom as desktop
  // unless the host claims capability "chrome.zoom".
  const RANGE = { min: 75, max: 200, step: 5 };
  const DESK_SCALE = 100;
  const PHONE_SCALE = 125;
  const CHOICES = {
    theme: ["system", "light", "dark"],
    contrast: ["system", "normal", "more"],
    motion: ["system", "full", "reduce"],
    bold: ["system", "off", "on"],
    targets: ["system", "off", "on"],
    links: ["system", "off", "on"],
    focus: ["auto", "on"],
  };
  let fitted = null;
  let sys = {};
  // auto → ask host once; css → classic zoom; native → host owns geometry
  let zoomMode = "auto";

  function isPhone() {
    try {
      const mm = window.matchMedia;
      if (!mm) return false;
      return mm("(hover: none)").matches && mm("(pointer: coarse)").matches;
    } catch { return false; }
  }
  const media = (q) => { try { return !!(window.matchMedia && matchMedia(q).matches); } catch { return false; } };

  function clampScale(n) {
    const x = Math.round(Number(n) / RANGE.step) * RANGE.step;
    if (!Number.isFinite(x)) return null;
    return Math.max(RANGE.min, Math.min(RANGE.max, x));
  }
  function readRaw() {
    try {
      if (typeof localStorage === "undefined") return {};
      const o = JSON.parse(localStorage.getItem(KEY) || "{}");
      return o && typeof o === "object" ? o : {};
    } catch { return {}; }
  }
  function writeRaw(o) {
    try { localStorage.setItem(KEY, JSON.stringify(o)); } catch {}
  }

  function defaults() {
    const phone = isPhone();
    const base = phone ? PHONE_SCALE : DESK_SCALE;
    const scale = sys.textScale ? clampScale(base * sys.textScale) : base;
    return { scale, fab: true, theme: "system", contrast: "system", motion: "system", bold: "system", targets: "system", links: "system", focus: "auto" };
  }

  function get() {
    const d = defaults();
    const o = readRaw();
    const out = { scale: o.scale == null ? d.scale : (clampScale(o.scale) ?? d.scale), phone: isPhone(), fab: true };
    for (const [k, list] of Object.entries(CHOICES)) out[k] = list.includes(o[k]) ? o[k] : d[k];
    out.defaultScale = d.scale;
    out.sys = Object.assign({}, sys);
    out.zoomMode = zoomMode;
    return out;
  }

  function ui() {
    const g = get();
    const pick = (v, onSys) => (v === "system" ? onSys : v);
    return {
      theme: pick(g.theme, sys.dark != null ? (sys.dark ? "dark" : "light") : media("(prefers-color-scheme: dark)") ? "dark" : "light"),
      contrast: pick(g.contrast, sys.contrast || media("(prefers-contrast: more)") ? "more" : "normal"),
      motion: pick(g.motion, sys.reduceMotion || media("(prefers-reduced-motion: reduce)") ? "reduce" : "full"),
      bold: pick(g.bold, sys.bold ? "on" : "off"),
      targets: pick(g.targets, sys.buttonShapes || g.phone ? "on" : "off"),
      links: pick(g.links, sys.buttonShapes ? "on" : "off"),
      focus: g.focus === "on" ? "on" : "auto",
    };
  }
  function applyUi(root) {
    const el = root || (typeof document !== "undefined" && document.documentElement);
    if (!el) return;
    const u = ui();
    for (const [k, v] of Object.entries(u)) el.setAttribute("data-lt-" + k, v);
  }

  function fabPos() {
    const p = readRaw().fabPos;
    if (!p || !Number.isFinite(+p.x) || !Number.isFinite(+p.y)) return null;
    return { x: +p.x, y: +p.y };
  }
  function clearScale(el) {
    if (!el || !el.style) return;
    for (const p of ["zoom", "width", "height", "minHeight", "transform", "transformOrigin", "position", "left", "top", "margin"]) el.style[p] = "";
  }
  function clearAllScale() {
    if (typeof document === "undefined") return;
    clearScale(document.documentElement);
    if (document.body) clearScale(document.body);
    if (fitted) clearScale(fitted);
    fitted = null;
  }
  // Painted factor: what one body px is on screen. 1 when the host owns geometry.
  let painted = 1;
  /**
   * Page Size, same in every engine: body becomes a viewport-sized pixel box scaled from the
   * corner. CSS zoom on the root is not used — WebKit resolves it differently (box shrinks to the
   * top-left, hit-testing drifts). Transforms hit-test identically everywhere, and fixed
   * overlays inside body fill the scaled box. Shell code that mixes clientX with style px
   * converts through LT.chrome.px().
   */
  function paintCssZoom(z) {
    if (typeof document === "undefined") return;
    clearAllScale();
    painted = 1;
    const b = document.body;
    if (!b || !(z > 0) || z === 1) return;
    const w = document.documentElement.clientWidth || window.innerWidth;
    const h = window.innerHeight;
    b.style.position = "fixed";
    b.style.left = "0";
    b.style.top = "0";
    b.style.margin = "0";
    b.style.width = w / z + "px";
    b.style.height = h / z + "px";
    b.style.transformOrigin = "0 0";
    b.style.transform = "scale(" + z + ")";
    fitted = b;
    painted = z;
  }
  /** Viewport in body px (what left/top mean inside the page). */
  function vp() {
    const z = painted || 1;
    return { z, w: (document.documentElement.clientWidth || window.innerWidth) / z, h: window.innerHeight / z };
  }
  /** Screen px (clientX, getBoundingClientRect) → body px. */
  function px(n) { return Number(n) / (painted || 1); }
  function ensureViewport() {
    if (!document.head) return;
    let m = document.querySelector('meta[name="viewport"]');
    if (!m) {
      m = document.createElement("meta");
      m.setAttribute("name", "viewport");
      document.head.appendChild(m);
    }
    if (!m.getAttribute("content"))
      m.setAttribute("content", "width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover");
  }
  function askHostZoom(z) {
    const n = typeof window !== "undefined" && window.EUSNative;
    if (!n || typeof n.invoke !== "function") {
      zoomMode = "css";
      paintCssZoom(z);
      return;
    }
    n.invoke("chrome.zoom", { z }).then((r) => {
      if (r && r.native) {
        zoomMode = "native";
        clearAllScale();
        painted = 1;
        return;
      }
      zoomMode = "css";
      paintCssZoom(get().scale / 100);
    }).catch(() => {
      zoomMode = "css";
      paintCssZoom(get().scale / 100);
    });
  }
  function applyZoom() {
    if (typeof document === "undefined") return;
    ensureViewport();
    const z = get().scale / 100;
    document.documentElement.style.setProperty("--lt-zoom", String(z));
    if (zoomMode === "native") {
      clearAllScale();
      painted = 1;
      askHostZoom(z);
      return;
    }
    if (zoomMode === "auto" && window.EUSNative && typeof window.EUSNative.invoke === "function") {
      // Prefer host geometry when offered; do not paint CSS until we know (avoids double scale).
      askHostZoom(z);
      return;
    }
    zoomMode = "css";
    paintCssZoom(z);
  }
  function changed() {
    applyZoom();
    applyUi();
    try { window.dispatchEvent(new CustomEvent("lt-chrome", { detail: ui() })); } catch {}
  }

  function set(patch) {
    const o = readRaw();
    const p = patch || {};
    if ("scale" in p) {
      if (p.scale == null) delete o.scale;
      else { const n = clampScale(p.scale); if (n == null) delete o.scale; else o.scale = n; }
    }
    for (const [k, list] of Object.entries(CHOICES)) {
      if (!(k in p)) continue;
      if (p[k] == null || !list.includes(p[k])) delete o[k]; else o[k] = p[k];
    }
    if ("fabPos" in p) {
      const fp = p.fabPos;
      if (!fp) delete o.fabPos;
      else if (Number.isFinite(+fp.x) && Number.isFinite(+fp.y)) o.fabPos = { x: Math.round(+fp.x), y: Math.round(+fp.y) };
    }
    if ("reset" in p && p.reset) { for (const k of ["scale", ...Object.keys(CHOICES)]) delete o[k]; }
    writeRaw(o);
    changed();
    return get();
  }

  /** Host pushes normalized a11y — textScale is a number, not a vendor enum. */
  function takeNative(a) {
    if (!a || typeof a !== "object") return;
    const contrast = a.contrast != null ? a.contrast : (a.darker != null ? a.darker : a.reduceTransparency);
    const voice = a.screenReader != null ? a.screenReader : a.voiceOver;
    sys = {
      bold: !!a.bold,
      reduceMotion: !!a.reduceMotion,
      contrast: !!contrast,
      buttonShapes: !!a.buttonShapes,
      voiceOver: !!voice,
      textScale: Number(a.textScale) > 0 ? Number(a.textScale) : 0,
      dark: typeof a.dark === "boolean" ? a.dark : undefined,
    };
    changed();
  }
  function hookNative() {
    const n = typeof window !== "undefined" && window.EUSNative;
    if (!n || typeof n.invoke !== "function" || hookNative.done) return;
    hookNative.done = true;
    n.invoke("a11y.info").then(takeNative).catch(() => {});
    if (typeof n.on === "function") n.on("a11y", (m) => takeNative(m && (m.info || m)));
  }

  function apply() {
    if (typeof document === "undefined") return;
    let s = document.getElementById("lt-theme");
    if (!s) {
      s = document.createElement("style");
      s.id = "lt-theme";
      document.head.appendChild(s);
    }
    s.textContent = CSS;
    applyZoom();
    applyUi();
    hookNative();
  }
  apply();
  if (typeof document !== "undefined") {
    if (!document.body) document.addEventListener("DOMContentLoaded", applyZoom, { once: true });
    document.addEventListener("fullscreenchange", applyZoom);
    // Layout viewport only — never visualViewport (keyboard must not re-flow Size).
    window.addEventListener("resize", applyZoom);
    // The shell is a fixed box, so the document never scrolls on purpose. iOS scrolls it to
    // reveal a focused field and often leaves it there; every frame rect then shifts and the
    // safe-area / keyboard insets derived from those rects grow with each focus.
    const pin = () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); };
    window.addEventListener("scroll", pin, { passive: true });
    window.addEventListener("focusout", () => setTimeout(pin, 50));
    if (window.visualViewport) window.visualViewport.addEventListener("resize", pin);
    for (const q of ["(prefers-color-scheme: dark)", "(prefers-contrast: more)", "(prefers-reduced-motion: reduce)"]) {
      try { matchMedia(q).addEventListener("change", changed); } catch {}
    }
    window.addEventListener("pointerdown", () => document.documentElement.setAttribute("data-lt-input", "pointer"), true);
    window.addEventListener("keydown", (e) => { if (e.key === "Tab" || e.key.startsWith("Arrow")) document.documentElement.setAttribute("data-lt-input", "key"); }, true);
  }

  const chrome = {
    key: KEY, range: RANGE, deskScale: DESK_SCALE, phoneScale: PHONE_SCALE, choices: CHOICES,
    isPhone, defaults, get, set, ui, applyUi, fabPos, apply: applyZoom, vp, px,
  };
  window.LT = Object.assign(window.LT || {}, { theme: { apply, CSS }, chrome });
  if (window.LT && LT.registerSource) LT.registerSource("sys/theme.js", __lt_sys_theme);
})();
