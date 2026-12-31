// core/sandbox.js — every /hub program except the shell runs in its own sandboxed frame.
// The frame has an opaque origin: no IndexedDB, no user key, no other app's memory, no host
// DOM. Its `kernel` is a thin client; each call is posted here, tagged with this frame's app,
// and executed by LT.Gate. Apps keep the familiar surface (kernel.call / db / on / svc …).
(function __lt_core_sandbox(){
  // Pure libraries a guest may use locally (no stores, no network, no key).
  const GUEST_MODULES = [
    "linetree.js", "sys/paths.js", "sys/lang.js", "core/util.js", "core/trust.js", "core/carry.js",
    "core/pathdb.js", "core/node.js", "core/wire.js", "core/ui.js", "core/qr.js", "core/sign.js", "core/mapkit.js", "core/place.js",
  ];
  const SANDBOX = "allow-scripts allow-forms allow-modals allow-downloads allow-pointer-lock";
  const ALLOW = "camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'";
  const BOOT_TIMEOUT_MS = 20000;

  const guests = new Set();
  const owners = new Map(); // svc namespace → guest that published it
  const moduleCache = new WeakMap();
  const hooked = new WeakSet();
  let listening = false;

  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split("\n")).map(String).filter(Boolean);

  function guestModules(k) {
    if (!moduleCache.has(k)) {
      moduleCache.set(k, (async () => {
        const sys = (LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
        const out = [];
        for (const rel of GUEST_MODULES) {
          let src = await k.db.resolveText([...sys, ...rel.split("/")]).catch(() => undefined);
          if (!src && LT.SOURCES) src = LT.SOURCES[rel];
          if (!src && LT.fetchLocal) src = await LT.fetchLocal(rel);
          if (!src) throw new Error("guest module missing: " + rel);
          out.push(src);
        }
        return out;
      })());
    }
    return moduleCache.get(k);
  }

  /** Safe-area insets left over where this app actually sits: whatever the shell (status
   *  bar padding, dock) already covers is not the app's to pad again. */
  function hostVars(box) {
    const out = {};
    if (typeof document === "undefined" || !document.body) return out;
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;left:0;top:0;"
      + "padding:var(--lt-sat,0px) var(--lt-sar,0px) var(--lt-sab,0px) var(--lt-sal,0px)";
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const px = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
    const sat = px(cs.paddingTop), sar = px(cs.paddingRight), sab = px(cs.paddingBottom), sal = px(cs.paddingLeft);
    probe.remove();
    const r = pageRect(box);
    const V = LT.chrome && LT.chrome.vp ? LT.chrome.vp() : { w: window.innerWidth || 0, h: window.innerHeight || 0 };
    const vw = V.w, vh = V.h;
    const on = r && r.width > 0 && r.height > 0;
    out["--lt-sat"] = Math.max(0, on ? sat - r.top : sat) + "px";
    out["--lt-sal"] = Math.max(0, on ? sal - r.left : sal) + "px";
    out["--lt-sar"] = Math.max(0, on ? sar - (vw - r.right) : sar) + "px";
    out["--lt-sab"] = Math.max(0, on ? sab - (vh - r.bottom) : sab) + "px";
    return out;
  }
  /** Element rect in page px (undoes the Size scale). */
  function pageRect(el) {
    const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (!r) return null;
    const z = LT.chrome && LT.chrome.vp ? LT.chrome.vp().z : 1;
    return { top: r.top / z, left: r.left / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z };
  }
  /** Keyboard height over the whole window, page px. */
  function keyboardInset() {
    const vv = window.visualViewport;
    if (!vv) return 0;
    const z = LT.chrome && LT.chrome.vp ? LT.chrome.vp().z : 1;
    return Math.max(0, Math.round((window.innerHeight - vv.height - vv.offsetTop) / z));
  }
  /** What the keyboard actually covers of this box — apps pad exactly this, nothing more. */
  function keyboardOver(box, kb) {
    if (!(kb > 0)) return 0;
    const r = pageRect(box);
    if (!r || !(r.height > 0)) return kb;
    const vh = LT.chrome && LT.chrome.vp ? LT.chrome.vp().h : window.innerHeight;
    return Math.max(0, Math.round(kb - (vh - r.bottom)));
  }
  // One probe per page. Apps read the snapshot as kernel.env.gpu; hosts run WebGL2/WebGPU on the GPU.
  const gpuState = { webgl2: false, webgpu: false };
  let gpuP = null;
  function probeGpu() {
    if (gpuP) return gpuP;
    gpuP = (async () => {
      try {
        if (typeof document !== "undefined" && document.createElement) {
          const c = document.createElement("canvas");
          gpuState.webgl2 = !!(c.getContext && c.getContext("webgl2"));
        }
      } catch {}
      try {
        const nav = typeof navigator !== "undefined" ? navigator : null;
        if (nav && nav.gpu && typeof nav.gpu.requestAdapter === "function") {
          const adapter = await Promise.race([
            nav.gpu.requestAdapter(),
            new Promise((r) => setTimeout(() => r(null), 2000)),
          ]);
          gpuState.webgpu = !!adapter;
        }
      } catch {}
      return gpuState;
    })();
    return gpuP;
  }
  function env(box) {
    const n = window.EUSNative;
    return {
      css: (LT.theme && LT.theme.CSS) || "",
      vars: hostVars(box),
      kb: keyboardOver(box, keyboardInset()),
      native: !!(n && typeof n.invoke === "function"),
      phone: !!(LT.chrome && LT.chrome.isPhone && LT.chrome.isPhone()),
      gpu: { webgl2: !!gpuState.webgl2, webgpu: !!gpuState.webgpu },
      ui: LT.chrome && LT.chrome.ui ? LT.chrome.ui() : null,
    };
  }

  function post(g, msg) {
    if (g.destroyed || !g.frame.contentWindow) return false;
    try { g.frame.contentWindow.postMessage(Object.assign({ lt: 1 }, msg), "*"); return true; }
    catch { return false; }
  }
  function strip(v, depth = 0) {
    if (depth > 12 || typeof v === "function") return undefined;
    if (!v || typeof v !== "object" || ArrayBuffer.isView(v) || v instanceof ArrayBuffer || v instanceof Blob) return v;
    if (Array.isArray(v)) return v.map((x) => strip(x, depth + 1));
    const o = {};
    for (const [key, x] of Object.entries(v)) {
      const y = strip(x, depth + 1);
      if (y !== undefined) o[key] = y;
    }
    return o;
  }
  function send(g, msg) { return post(g, msg) || post(g, strip(msg)); }
  function broadcast(k, msg) { for (const g of guests) if (g.k === k) send(g, msg); }

  function errOut(e) {
    return { message: String((e && e.message) || e || "failed"), name: (e && e.name) || "Error", kind: (e && e.kind) || "" };
  }
  function errIn(e) {
    const err = new Error((e && e.message) || "failed");
    if (e && e.name) err.name = e.name;
    if (e && e.kind) err.kind = e.kind;
    return err;
  }

  /** Functions in a launch target (picker callbacks) become handles the guest calls back. */
  function packTarget(g, v, depth = 0) {
    if (typeof v === "function") { g.fns.push(v); return { __ltfn: g.fns.length - 1 }; }
    if (!v || typeof v !== "object" || depth > 4 || ArrayBuffer.isView(v)) return v;
    if (Array.isArray(v)) return v.map((x) => packTarget(g, x, depth + 1));
    const o = {};
    for (const [key, x] of Object.entries(v)) o[key] = packTarget(g, x, depth + 1);
    return o;
  }

  function cleanEvent(ev, data) {
    if (ev === "post" && data && typeof data === "object") {
      const p = data.peer;
      return {
        claim: data.claim, msg: data.msg, notify: !!data.notify,
        from: p ? { pub: p.pub || "", traceid: p.traceid || p.tid || "" } : null,
      };
    }
    if (ev === "peer") return data ? { pub: data.pub || "", traceid: data.traceid || data.tid || "" } : null;
    return data;
  }

  function invoke(g, m, args) {
    if (g.destroyed) return Promise.reject(new Error(g.app.name + " closed"));
    const id = ++g.seq;
    return new Promise((resolve, reject) => {
      g.invokes.set(id, { resolve, reject });
      if (!send(g, { t: "invoke", id, m, args })) {
        g.invokes.delete(id);
        reject(new Error("arguments could not be sent to " + g.app.name));
      }
    });
  }

  async function sandboxOp(g, op, args) {
    const k = g.k;
    if (op === "svc") {
      const [ns, methods, docs] = args;
      const name = String(ns || "").trim();
      if (name !== g.app.name) throw new Error("an app publishes only its own namespace: " + g.app.name);
      if (LT.Gate.isOsNamespace(name)) throw new Error("namespace reserved by the OS: " + name);
      if (methods == null) {
        if (owners.get(name) === g) { owners.delete(name); k.svc(name, null); }
        g.ns = null;
        return null;
      }
      const api = {};
      for (const m of methods) api[String(m)] = (...a) => invoke(g, String(m), a);
      k.svc(name, api, docs || undefined);
      owners.set(name, g);
      g.ns = name;
      return true;
    }
    if (op === "reload") {
      setTimeout(() => remount(g).catch((e) => console.error("reload", g.app.name, e)), 0);
      return true;
    }
    if (op === "targetFn") {
      const fn = g.fns[Number(args[0])];
      if (typeof fn !== "function") throw new Error("launch callback gone");
      return fn(...(Array.isArray(args[1]) ? args[1] : []));
    }
    return undefined;
  }
  const SANDBOX_OPS = new Set(["svc", "reload", "targetFn"]);

  async function onRpc(g, m) {
    let ok = true;
    let value;
    try {
      const op = String(m.op || "");
      value = SANDBOX_OPS.has(op) ? await sandboxOp(g, op, m.args || []) : await LT.Gate.exec(g.k, g.app, op, m.args);
    } catch (e) {
      ok = false;
      value = errOut(e);
    }
    const msg = ok ? { t: "res", id: m.id, ok: true, value } : { t: "res", id: m.id, ok: false, error: value };
    if (!post(g, msg) && ok) post(g, { t: "res", id: m.id, ok: false, error: { message: "result could not be sent to the app" } });
  }

  function onSub(g, m) {
    const k = g.k;
    const sid = m.sid;
    const emit = (args) => send(g, { t: "ev", sid, args });
    let off = null;
    try {
      if (m.kind === "on") {
        const ev = String(m.key || "");
        off = k.on(ev, (data) => { if (LT.Gate.eventOk(k, g.app, ev)) emit([cleanEvent(ev, data)]); });
      } else if (m.kind === "watch") {
        LT.Gate.reachOk(k, g.app.path, m.key, "read").then((ok) => {
          if (!ok || g.destroyed) return;
          const unwatch = k.db.watch(m.key, (...a) => emit(a));
          if (typeof unwatch === "function") g.subs.set(sid, unwatch);
        }).catch((e) => console.error("sandbox watch", g.app.name, e));
        return;
      } else if (m.kind === "frames") {
        if (LT.Gate.isOsFrame && LT.Gate.isOsFrame(g.app.name)) return;
        off = k.frames.on(g.app.name, (peer, h, payload) => emit([
          { pub: (peer && peer.pub) || "", traceid: (peer && (peer.traceid || peer.tid)) || "" }, h, payload,
        ]));
      }
    } catch (e) { console.error("sandbox sub", g.app.name, e); }
    if (typeof off === "function") g.subs.set(sid, off);
  }

  function byWindow(w) {
    for (const g of guests) if (g.frame.contentWindow === w) return g;
    return null;
  }
  function onMessage(e) {
    const g = byWindow(e.source);
    if (!g || g.destroyed) return;
    const m = e.data;
    if (!m || m.lt !== 1 || typeof m.t !== "string") return;
    switch (m.t) {
      case "hello":
        // A srcdoc iframe reloads when its pane is shown again. The new document asks
        // again; the first boot flag must not leave that document empty.
        if (g.booted) {
          for (const off of g.subs.values()) { try { off(); } catch {} }
          g.subs.clear();
          for (const p of g.invokes.values()) { try { p.reject(new Error(g.app.name + " reloaded")); } catch {} }
          g.invokes.clear();
        }
        g.booted = true;
        send(g, g.boot);
        return;
      case "ready": if (g.onReady) g.onReady(); return;
      case "key": {
        // System shortcuts typed inside an app belong to the shell (switch, Start, full screen).
        const d = m.key && typeof m.key === "object" ? m.key : {};
        try { window.dispatchEvent(new CustomEvent("lt-guest-key", { detail: { key: String(d.key || ""), code: String(d.code || ""), ctrl: !!d.ctrl, meta: !!d.meta, shift: !!d.shift, alt: !!d.alt, app: g.app.key } })); } catch {}
        return;
      }
      case "fail": if (g.onFail) g.onFail(errIn(m.error)); return;
      case "rpc": onRpc(g, m); return;
      case "sub": onSub(g, m); return;
      case "unsub": {
        const off = g.subs.get(m.sid);
        if (off) { g.subs.delete(m.sid); try { off(); } catch {} }
        return;
      }
      case "invokeRes": {
        const p = g.invokes.get(m.id);
        if (!p) return;
        g.invokes.delete(m.id);
        if (m.ok) p.resolve(m.value); else p.reject(errIn(m.error));
        return;
      }
    }
  }

  let envT = 0;
  function pushEnv() {
    clearTimeout(envT);
    envT = setTimeout(() => {
      const kb = keyboardInset();
      const ui = LT.chrome && LT.chrome.ui ? LT.chrome.ui() : null;
      if (document.body) document.body.classList.toggle("lt-typing", kb > 0);
      for (const g of guests) {
        const box = g.frame.isConnected ? g.frame : g.container;
        post(g, { t: "env", env: { vars: hostVars(box), kb: keyboardOver(box, kb), ui } });
      }
    }, 30);
  }
  /** Remote pointer/keys for the app in this frame. Host posts them; the frame dispatches locally. */
  function input(container, msg) {
    for (const g of guests) {
      if (g.destroyed) continue;
      if (g.frame === container || g.container === container || (container && container.contains && container.contains(g.frame))) {
        post(g, { t: "input", input: msg || {} });
        return true;
      }
    }
    return false;
  }
  /** Controller input for the app living in container: move · activate · back · menu · scroll. */
  function pad(container, msg) {
    for (const g of guests) {
      if (g.destroyed) continue;
      if (g.container === container || (container && container.contains && container.contains(g.frame))) { post(g, Object.assign({ t: "pad" }, msg)); return true; }
    }
    return false;
  }
  function listen() {
    if (listening) return;
    listening = true;
    window.addEventListener("message", onMessage);
    window.addEventListener("lt-chrome", pushEnv);
    window.addEventListener("resize", pushEnv);
    document.addEventListener("fullscreenchange", pushEnv);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", pushEnv);
      window.visualViewport.addEventListener("scroll", pushEnv);
    }
    try {
      new MutationObserver(pushEnv).observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    } catch {}
    // Dock show/hide (.sh.is-fs) changes whether guests may pad --lt-sab.
    try {
      new MutationObserver(pushEnv).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
    } catch {}
    setInterval(() => { for (const g of [...guests]) if (!g.frame.isConnected) destroy(g); }, 3000);
  }
  function hook(k) {
    if (hooked.has(k)) return;
    hooked.add(k);
    k.on("config", (c) => broadcast(k, { t: "config", config: c }));
    k.on("identity", () => broadcast(k, { t: "id", id: { pubHex: k.id.pubHex, traceid: k.id.traceid } }));
  }

  function guestHtml(pol) {
    const net = pol.net !== "deny";
    const csp = [
      "default-src 'none'",
      "script-src 'unsafe-inline' 'unsafe-eval'",
      "style-src 'unsafe-inline'",
      "img-src data: blob:" + (net ? " https: http:" : ""),
      "media-src data: blob:",
      "font-src data:",
      "connect-src data: blob:" + (net ? " https: http: wss: ws:" : ""),
      "worker-src blob:",
      "frame-src 'none'",
      "object-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
    ].join("; ");
    return "<!doctype html><html><head><meta charset=\"utf-8\">"
      + "<meta http-equiv=\"Content-Security-Policy\" content=\"" + csp + "\">"
      + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">"
      + "<style id=\"lt-theme\"></style><style id=\"lt-env\"></style>"
      + "<style>html,body{margin:0;width:100%;height:100%;overflow:hidden}#lt-app{height:100%;overflow:auto;-webkit-overflow-scrolling:touch}</style>"
      + "</head><body><div id=\"lt-app\"></div><script>(" + guestMain.toString() + ")();</" + "script></body></html>";
  }

  /** Mount a program into container. Resolves once the app function returned. */
  async function mount(k, spec) {
    listen();
    hook(k);
    const path = toSegs(spec.path);
    const app = { path, name: path[path.length - 1] || "app", key: path.join("/"), hash: spec.hash || "" };
    const pol = await LT.Gate.policy(k, path);
    await probeGpu();
    const modules = await guestModules(k);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", SANDBOX);
    frame.setAttribute("allow", ALLOW);
    frame.title = app.name;
    frame.style.cssText = "display:block;width:100%;height:100%;border:0;background:transparent";
    const g = {
      k, app, frame, container: spec.container, spec,
      subs: new Map(), invokes: new Map(), fns: [], seq: 0,
      ns: null, booted: false, destroyed: false, onReady: null, onFail: null,
    };
    g.boot = {
      t: "boot", modules, src: spec.src,
      app: { path: path.slice(), name: app.name, hash: app.hash },
      target: packTarget(g, spec.target),
      id: { pubHex: k.id.pubHex, traceid: k.id.traceid },
      config: k.config, env: env(spec.container), ops: LT.Gate.opNames(),
      lang: LT.Lang && LT.Lang.snapshot ? LT.Lang.snapshot() : null,
    };
    const ready = new Promise((resolve, reject) => { g.onReady = resolve; g.onFail = reject; });
    const timer = setTimeout(() => g.onFail(new Error(app.name + " did not start")), BOOT_TIMEOUT_MS);
    guests.add(g);
    if (spec.container.style) spec.container.style.overflow = "hidden";
    frame.srcdoc = guestHtml(pol);
    spec.container.appendChild(frame);
    try { await ready; }
    catch (e) { destroy(g); throw e; }
    finally { clearTimeout(timer); }
    return { app: Object.assign({}, app), destroy: () => destroy(g), reload: () => remount(g) };
  }

  function destroy(g) {
    if (g.destroyed) return;
    g.destroyed = true;
    guests.delete(g);
    for (const off of g.subs.values()) { try { off(); } catch {} }
    g.subs.clear();
    for (const p of g.invokes.values()) p.reject(new Error(g.app.name + " closed"));
    g.invokes.clear();
    const same = (x) => x.k === g.k && x.app.path.join("/") === g.app.path.join("/");
    if (window.LT.Gate && LT.Gate.release && ![...guests].some(same)) LT.Gate.release(g.k, g.app.path).catch(() => {});
    if (g.ns && owners.get(g.ns) === g) {
      owners.delete(g.ns);
      try { g.k.svc(g.ns, null); } catch {}
    }
    try { g.frame.remove(); } catch {}
  }
  async function remount(g) {
    const { container, target } = g.spec;
    destroy(g);
    container.innerHTML = "";
    return g.k.run(g.app.path, container, target);
  }
  function unmount(container) {
    for (const g of [...guests]) {
      if (g.container === container || (container && container.contains && container.contains(g.frame))) destroy(g);
    }
  }

  // ---- runs inside the frame (opaque origin); must not close over anything above ----------
  function guestMain() {
    "use strict";
    const HOST = window.parent;
    const send = (m) => HOST.postMessage(Object.assign({ lt: 1 }, m), "*");
    const pending = new Map();
    const subs = new Map();
    const kb = new Set();
    let seq = 0;
    let api = null;
    let K = null;

    function errIn(e) {
      const err = new Error((e && e.message) || "failed");
      if (e && e.name) err.name = e.name;
      if (e && e.kind) err.kind = e.kind;
      return err;
    }
    function errOut(e) {
      return { message: String((e && e.message) || e || "failed"), name: (e && e.name) || "Error", kind: (e && e.kind) || "" };
    }
    function rpc(op, args) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try { send({ t: "rpc", id, op, args: args || [] }); }
        catch (e) { pending.delete(id); reject(e); }
      });
    }
    function sub(kind, key, cb) {
      if (typeof cb !== "function") throw new TypeError(kind + " needs a callback");
      const sid = ++seq;
      subs.set(sid, cb);
      send({ t: "sub", sid, kind, key });
      return () => { if (subs.delete(sid)) send({ t: "unsub", sid }); };
    }
    function setIn(obj, dotted, fn) {
      const parts = dotted.split(".");
      let o = obj;
      for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]] || (o[parts[i]] = {});
      if (o[parts[parts.length - 1]] === undefined) o[parts[parts.length - 1]] = fn;
    }
    function segs(p) {
      return (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
    }
    function applyEnv(env) {
      if (!env) return;
      if (env.css != null) document.getElementById("lt-theme").textContent = env.css;
      if (env.vars) {
        const vars = Object.assign({ "--lt-zoom": "1" }, env.vars);
        document.getElementById("lt-env").textContent = ":root{" + Object.keys(vars).map((n) => n + ":" + vars[n]).join(";") + "}";
      }
      if (env.ui && typeof env.ui === "object") {
        for (const [k, v] of Object.entries(env.ui)) document.documentElement.setAttribute("data-lt-" + k, String(v));
      }
      if (env.kb != null) {
        document.documentElement.style.setProperty("--lt-kb", env.kb + "px");
        if (K && K.env.kb !== env.kb) {
          K.env.kb = env.kb;
          for (const cb of kb) { try { cb({ kb: env.kb }); } catch (e) { console.error(e); } }
        }
      }
    }
    // Typing mode ends on any tap outside a field, so collapsed chrome always comes back.
    document.addEventListener("pointerdown", (e) => {
      const a = document.activeElement;
      if (!a || a === document.body || !(K && K.env.kb > 0)) return;
      const t = e.target && e.target.closest ? e.target.closest("input,textarea,select,button,label,[contenteditable],[data-keep-kb]") : null;
      if (!t) a.blur();
    }, true);
    function revive(v) {
      if (!v || typeof v !== "object" || ArrayBuffer.isView(v)) return v;
      if (typeof v.__ltfn === "number" && Object.keys(v).length === 1) {
        const n = v.__ltfn;
        return (...a) => rpc("targetFn", [n, a]);
      }
      if (Array.isArray(v)) return v.map(revive);
      const o = {};
      for (const key of Object.keys(v)) o[key] = revive(v[key]);
      return o;
    }

    function makeKernel(m) {
      const id = Object.assign({}, m.id);
      const k = {
        id,
        app: Object.freeze({ path: m.app.path.slice(), name: m.app.name, hash: m.app.hash }),
        config: m.config || {},
        env: {
          kb: (m.env && m.env.kb) || 0,
          native: !!(m.env && m.env.native),
          phone: !!(m.env && m.env.phone),
          gpu: { webgl2: !!(m.env && m.env.gpu && m.env.gpu.webgl2), webgpu: !!(m.env && m.env.gpu && m.env.gpu.webgpu) },
        },
        call: (ref, params) => rpc("call", [ref, params === undefined ? null : params]),
        on(ev, cb) {
          const name = String(ev || "");
          if (name === "keyboard") {
            if (typeof cb !== "function") throw new TypeError("on needs fn");
            kb.add(cb);
            return () => kb.delete(cb);
          }
          return sub("on", name, cb);
        },
        svc(ns, impl, docs) {
          if (impl == null) { api = null; return rpc("svc", [ns, null, null]); }
          api = impl;
          const methods = Object.keys(impl).filter((n) => typeof impl[n] === "function" && !n.startsWith("_"));
          return rpc("svc", [ns, methods, docs || null]);
        },
        cameraOpen: (opts) => rpc("call", ["camera.open", opts || {}]),
        reload: () => rpc("reload", []),
        peer: {
          send: (pub, frame, bytes, opts) => rpc("peer.send", [pub, frame, bytes == null ? null : bytes, opts || null]),
          online: (pub) => rpc("peer.online", [pub]),
          on: (cb) => sub("frames", "", cb),
        },
      };
      for (const op of m.ops || []) setIn(k, op, (...a) => rpc(op, a));
      k.db.watch = (path, cb) => sub("watch", path, cb);
      k.setConfig = async (patch) => { const c = await rpc("setConfig", [patch]); if (c && typeof c === "object") k.config = c; return c; };
      // Pure helpers: same answers as the kernel, no round trip.
      k.trust.home = () => ["contact", id.traceid, id.pubHex];
      k.trust.profileHome = () => ["profile", id.traceid, id.pubHex];
      k.trust.activityHome = () => ["activity", id.traceid, id.pubHex];
      k.appStatePath = (name) => {
        const n = String(name || "").replace(/\.json$/i, "").replace(/[^a-z0-9_-]/gi, "");
        if (!n) throw new Error("appStatePath needs name");
        return [...k.trust.profileHome(), "config", n];
      };
      k.looksLikeHubProgram = (p) => { const s = segs(p); return s[0] === "hub" && s.length >= 2; };
      k.stemPath = (p) => {
        const s = segs(p);
        const leaf = s[s.length - 1] || "";
        const stem = window.LT.PathDB.stem(leaf);
        return stem && stem !== leaf ? [...s.slice(0, -1), stem] : null;
      };
      return k;
    }

    // A single-file page runs as it is: same frame, same CSP, `window.kernel` instead of an argument.
    function runHtml(html, container) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      if (doc.title) document.title = doc.title;
      const scripts = [...doc.querySelectorAll("script")];
      for (const s of scripts) s.remove();
      for (const n of [...doc.head.querySelectorAll("style")]) container.appendChild(document.importNode(n, true));
      for (const n of [...doc.body.childNodes]) container.appendChild(document.importNode(n, true));
      window.kernel = K;
      for (const s of scripts) {
        const el = document.createElement("script");
        if (s.type) el.type = s.type;
        el.textContent = s.textContent;
        document.body.appendChild(el);
      }
    }

    function boot(m) {
      if (K) return;
      applyEnv(m.env);
      window.LT = { SOURCES: {}, registerSource() {}, registerApp() {} };
      for (const src of m.modules || []) {
        try { (0, eval)(src); } catch (e) { console.error("guest module", e); }
      }
      if (window.LT.Lang && LT.Lang.adopt && m.lang) LT.Lang.adopt(m.lang);
      if (window.LT.QR) delete window.LT.QR.svg;
      K = makeKernel(m);
      const container = document.getElementById("lt-app");
      let ret;
      try {
        ret = /^\s*</.test(m.src) ? runHtml(m.src, container)
          : new Function("kernel", "container", "LT", "target", m.src)(K, container, window.LT, revive(m.target));
      } catch (e) {
        container.textContent = String((e && e.message) || e);
        send({ t: "fail", error: errOut(e) });
        return;
      }
      Promise.resolve(ret).then(() => send({ t: "ready" }), (e) => {
        container.textContent = String((e && e.message) || e);
        send({ t: "fail", error: errOut(e) });
      });
    }

    window.addEventListener("message", async (e) => {
      if (e.source !== HOST) return;
      const m = e.data;
      if (!m || m.lt !== 1) return;
      switch (m.t) {
        case "boot": boot(m); return;
        case "res": {
          const p = pending.get(m.id);
          if (!p) return;
          pending.delete(m.id);
          if (m.ok) p.resolve(m.value); else p.reject(errIn(m.error));
          return;
        }
        case "ev": {
          const cb = subs.get(m.sid);
          if (cb) { try { cb.apply(null, m.args || []); } catch (err) { console.error(err); } }
          return;
        }
        case "invoke": {
          let out;
          try {
            const fn = api && api[m.m];
            if (typeof fn !== "function") throw new Error("unknown: " + m.m);
            out = { t: "invokeRes", id: m.id, ok: true, value: await fn.apply(api, m.args || []) };
          } catch (err) {
            out = { t: "invokeRes", id: m.id, ok: false, error: errOut(err) };
          }
          try { send(out); }
          catch { send({ t: "invokeRes", id: m.id, ok: false, error: { message: "result could not be returned" } }); }
          return;
        }
        case "env": applyEnv(m.env); return;
        case "config": if (K) K.config = m.config || {}; return;
        case "id": if (K) Object.assign(K.id, m.id || {}); return;
        case "pad": onPad(m); return;
        case "input": onInput(m.input); return;
      }
    });
    // ---- system keys out, controller in --------------------------------------------------
    const SYS_KEY = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape") return "pass";
      if (e.ctrlKey && e.key === "Tab") return "take";
      if (mod && !e.altKey && /^[1-9]$/.test(e.key)) return "take";
      if (mod && !e.shiftKey && !e.altKey && String(e.key).toLowerCase() === "k") return "take";
      if (mod && e.shiftKey && String(e.key).toLowerCase() === "f") return "take";
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) return "take";
      if (mod && !e.shiftKey && String(e.key).toLowerCase() === "w" && document.documentElement.getAttribute("data-lt-locked") === "1") return "take";
      return "";
    };
    window.addEventListener("pointerdown", () => document.documentElement.setAttribute("data-lt-input", "pointer"), true);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Tab" || e.key.startsWith("Arrow")) document.documentElement.setAttribute("data-lt-input", "key");
      const how = SYS_KEY(e);
      if (!how) return;
      if (how === "take") { e.preventDefault(); e.stopPropagation(); }
      send({ t: "key", key: { key: e.key, code: e.code, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey } });
    }, true);
    const FOCUSABLE = "a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex='-1']),[contenteditable=true],[role=button],"
      + "[data-k],[data-n],[data-row],[data-pub],[data-set],[data-tab],[data-tool],[data-ans],.wt-row";
    function visible(el) {
      if (el.disabled || el.closest("[hidden],[inert]")) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const st = getComputedStyle(el);
      if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return false;
      return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    }
    function candidates() {
      const out = [];
      const seen = new Set();
      for (const el of document.querySelectorAll(FOCUSABLE)) {
        if (seen.has(el)) continue;
        // A row's own buttons win over the row when both are candidates.
        seen.add(el);
        if (visible(el)) out.push(el);
      }
      return out;
    }
    function focusEl(el) {
      if (!el) return;
      if (!el.matches("a[href],button,input,select,textarea,summary,[tabindex]") && !el.isContentEditable) el.tabIndex = -1;
      try { el.focus({ preventScroll: true }); } catch { el.focus(); }
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    function move(dir) {
      const list = candidates();
      if (!list.length) return;
      const cur = document.activeElement && document.activeElement !== document.body && visible(document.activeElement) ? document.activeElement : null;
      if (!cur) return focusEl(list[0]);
      const a = cur.getBoundingClientRect();
      const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
      let best = null, bs = Infinity;
      for (const el of list) {
        if (el === cur || cur.contains(el) && dir !== "down" && dir !== "right") continue;
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const dx = x - ax, dy = y - ay;
        let main, cross;
        if (dir === "right") { if (r.left < a.right - 4 && dx <= 4) continue; main = Math.max(0, r.left - a.right); cross = Math.abs(dy); }
        else if (dir === "left") { if (r.right > a.left + 4 && dx >= -4) continue; main = Math.max(0, a.left - r.right); cross = Math.abs(dy); }
        else if (dir === "down") { if (r.top < a.bottom - 4 && dy <= 4) continue; main = Math.max(0, r.top - a.bottom); cross = Math.abs(dx); }
        else { if (r.bottom > a.top + 4 && dy >= -4) continue; main = Math.max(0, a.top - r.bottom); cross = Math.abs(dx); }
        const s = main + cross * 2.2;
        if (s < bs) { bs = s; best = el; }
      }
      if (best) focusEl(best);
      else {
        const sc = scroller(cur);
        if (sc) sc.scrollBy({ top: dir === "down" ? 240 : dir === "up" ? -240 : 0, left: dir === "right" ? 240 : dir === "left" ? -240 : 0 });
      }
    }
    function scroller(from) {
      let el = from || document.activeElement || document.body;
      while (el && el !== document.documentElement) {
        const st = getComputedStyle(el);
        if (/(auto|scroll)/.test(st.overflowY + st.overflowX) && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2)) return el;
        el = el.parentElement;
      }
      let big = null, area = 0;
      for (const c of document.querySelectorAll("*")) {
        if (c.scrollHeight > c.clientHeight + 20 && /(auto|scroll)/.test(getComputedStyle(c).overflowY)) {
          const a = c.clientWidth * c.clientHeight;
          if (a > area) { area = a; big = c; }
        }
      }
      return big || document.scrollingElement;
    }
    function key(el, k) {
      const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
      (el || document.body).dispatchEvent(ev);
      return ev.defaultPrevented;
    }
    function putText(el, text) {
      if (!el || text == null || text === "") return;
      try { el.focus(); } catch {}
      if (el.isContentEditable) { try { document.execCommand("insertText", false, text); } catch {} return; }
      if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") return;
      const a = el.selectionStart == null ? el.value.length : el.selectionStart;
      const b = el.selectionEnd == null ? el.value.length : el.selectionEnd;
      if (typeof el.setRangeText === "function") el.setRangeText(String(text), a, b, "end");
      else el.value = el.value.slice(0, a) + text + el.value.slice(b);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: String(text), inputType: "insertText" }));
    }
    function onInput(ev) {
      if (!ev) return;
      const x = Math.min(1, Math.max(0, Number(ev.x) || 0)) * innerWidth;
      const y = Math.min(1, Math.max(0, Number(ev.y) || 0)) * innerHeight;
      const el = document.elementFromPoint(x, y) || document.body;
      if (el.closest && el.closest("[data-lt-protect]")) return;
      const kind = String(ev.kind || "");
      const common = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
      if (kind === "down" || kind === "move" || kind === "up") {
        const buttons = kind === "up" ? 0 : 1;
        try { el.dispatchEvent(new PointerEvent(kind === "down" ? "pointerdown" : kind === "up" ? "pointerup" : "pointermove", Object.assign({ pointerId: 1, pointerType: "mouse", button: ev.button || 0, buttons }, common))); } catch (e) {}
        el.dispatchEvent(new MouseEvent(kind === "down" ? "mousedown" : kind === "up" ? "mouseup" : "mousemove", Object.assign({ button: ev.button || 0, buttons }, common)));
        if (kind === "down") { try { el.focus(); } catch (e) {} }
        if (kind === "up") el.dispatchEvent(new MouseEvent("click", Object.assign({ button: 0 }, common)));
        return;
      }
      const focused = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      const editable = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      const target = editable ? el : (focused || el);
      if (target.closest && target.closest("[data-lt-protect]")) return;
      if (kind === "wheel") {
        target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaX: ev.dx || 0, deltaY: ev.dy || 0 }));
        return;
      }
      if (kind === "key") {
        target.dispatchEvent(new KeyboardEvent("keydown", { key: ev.key || "", code: ev.code || "", bubbles: true, cancelable: true }));
        if (ev.key && String(ev.key).length === 1) putText(target, ev.key);
        target.dispatchEvent(new KeyboardEvent("keyup", { key: ev.key || "", code: ev.code || "", bubbles: true }));
        return;
      }
      if (kind === "text") putText(target, ev.text);
    }
    function onPad(m) {
      document.documentElement.setAttribute("data-lt-input", "pad");
      const el = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      if (m.action === "move") return move(m.dir);
      if (m.action === "scroll") { const sc = scroller(el); if (sc) sc.scrollBy({ top: m.dy || 0, left: m.dx || 0 }); return; }
      if (m.action === "activate") {
        if (!el) return move("down");
        if (el.matches("input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]")) { el.focus(); if (el.tagName === "SELECT" && el.showPicker) try { el.showPicker(); } catch {} return; }
        el.click();
        if (!el.matches("a,button,summary,input,label")) key(el, "Enter");
        return;
      }
      if (m.action === "menu") {
        const t = el || document.body;
        if (t.closest && t.closest("input,textarea,select,[contenteditable=true]")) return;
        const r = t.getBoundingClientRect();
        try { const s = window.getSelection(); if (s) s.removeAllRanges(); } catch {}
        t.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + Math.min(r.height / 2, 30) }));
        try { const s = window.getSelection(); if (s) s.removeAllRanges(); } catch {}
        return;
      }
      if (m.action === "back") {
        if (key(el, "Escape")) return;
        if (el && el.matches("input,textarea,select")) { el.blur(); return; }
        const b = document.querySelector("#wt-back,[data-x],[aria-label=Back],#fx-back:not(:disabled),#vw-prev");
        if (b && visible(b)) b.click();
      }
    }
    send({ t: "hello" });
  }

  window.LT = Object.assign(window.LT || {}, {
    Sandbox: { mount, unmount, pad, input, gpu: probeGpu, env, GUEST_MODULES: GUEST_MODULES.slice() },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/sandbox.js", __lt_core_sandbox);
})();
