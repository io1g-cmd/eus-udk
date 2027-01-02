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
  const COMPARTMENT_SANDBOX = "allow-scripts";
  const ALLOW = "camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'";
  const BOOT_TIMEOUT_MS = 20000;
  const MAX_VIEW_DEPTH = 4;
  const COMPARTMENT_SRC_MAX = 512 * 1024;

  const guests = new Set();
  const owners = new Map(); // svc namespace → guest that published it
  const byPath = new WeakMap(); // kernel → Map<pathKey, guest>
  const moduleCache = new WeakMap();
  const hooked = new WeakSet();
  let listening = false;
  let viewSeq = 0;

  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  function pathMap(k) {
    let m = byPath.get(k);
    if (!m) { m = new Map(); byPath.set(k, m); }
    return m;
  }
  function guestByPath(k, path) {
    const key = toSegs(path).join("/");
    const g = pathMap(k).get(key);
    return g && !g.destroyed ? g : null;
  }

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
  function send(g, msg) { return g.host ? g.host(msg) : post(g, msg) || post(g, strip(msg)); }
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

  function invoke(g, m, args, ctx) {
    if (g.destroyed) return Promise.reject(new Error(g.app.name + " closed"));
    const id = ++g.seq;
    return new Promise((resolve, reject) => {
      g.invokes.set(id, { resolve, reject });
      if (!send(g, { t: "invoke", id, m, args, ctx: ctx || null })) {
        g.invokes.delete(id);
        reject(new Error("arguments could not be sent to " + g.app.name));
      }
    });
  }
  function invokeByPath(k, path, m, args, ctx) {
    const g = guestByPath(k, path);
    if (!g) return Promise.reject(new Error("provider not running: /" + toSegs(path).join("/")));
    return invoke(g, String(m), Array.isArray(args) ? args : (args === undefined ? [] : [args]), ctx);
  }

  function updateViewGeometry(parent, rec, geom) {
    if (!rec || rec.closed || !parent || parent.destroyed) return;
    rec.lastGeom = geom;
    const cw = rec.clipWrap;
    const fr = rec.child && rec.child.frame;
    if (!cw || !fr) return;
    const fw = parent.frame.clientWidth || 0;
    const fh = parent.frame.clientHeight || 0;
    const ox = parent.frame.offsetLeft || 0;
    const oy = parent.frame.offsetTop || 0;
    if (!geom || !geom.visible || fw <= 0 || fh <= 0) {
      cw.style.display = "none";
      return;
    }
    const r = geom.rect || {};
    const c = geom.clip || { left: 0, top: 0, right: fw, bottom: fh };
    const cL = Math.max(0, Math.min(fw, Number(c.left) || 0));
    const cT = Math.max(0, Math.min(fh, Number(c.top) || 0));
    const cR = Math.max(cL, Math.min(fw, Number(c.right) || 0));
    const cB = Math.max(cT, Math.min(fh, Number(c.bottom) || 0));
    const rL = Number(r.left) || 0;
    const rT = Number(r.top) || 0;
    const rW = Math.max(0, Number(r.width) || 0);
    const rH = Math.max(0, Number(r.height) || 0);
    const vL = Math.max(cL, rL);
    const vT = Math.max(cT, rT);
    const vR = Math.min(cR, rL + rW);
    const vB = Math.min(cB, rT + rH);
    const vW = Math.max(0, vR - vL);
    const vH = Math.max(0, vB - vT);
    if (vW < 1 || vH < 1) {
      cw.style.display = "none";
      return;
    }
    cw.style.display = "block";
    cw.style.left = (ox + vL) + "px";
    cw.style.top = (oy + vT) + "px";
    cw.style.width = vW + "px";
    cw.style.height = vH + "px";
    fr.style.position = "absolute";
    fr.style.left = (rL - vL) + "px";
    fr.style.top = (rT - vT) + "px";
    fr.style.width = rW + "px";
    fr.style.height = rH + "px";
  }

  function destroyView(parent, vid) {
    if (!parent || !parent.views) return false;
    const rec = parent.views.get(vid);
    if (!rec || rec.closed) return false;
    rec.closed = true;
    parent.views.delete(vid);
    if (rec.child) destroy(rec.child);
    try { if (rec.clipWrap) rec.clipWrap.remove(); } catch {}
    return true;
  }

  async function mountChildView(parent, vid, spec) {
    const k = parent.k;
    const o = spec && typeof spec === "object" ? spec : {};
    if (parent.zeroPower) throw Object.assign(new Error("permission denied: Zero-power compartment"), { name: "PermissionDenied", kind: "compartment" });
    if ((parent.viewDepth || 0) >= MAX_VIEW_DEPTH) throw new Error("view nesting limit exceeded");
    const parentLim = await LT.Gate.limitsFor(k, parent.app);
    if (parentLim.zero || parentLim.deny.has("view") || (parent.dropped && parent.dropped.has("view"))) {
      throw Object.assign(new Error("permission denied: Embedded view"), { name: "PermissionDenied", kind: "view" });
    }
    const isCompartment = !!o.compartment;
    let roleKey = null;
    let roleName = null;
    let roleV = null;
    let providerPath = null;
    let providerLabel = "";
    let fallback = false;
    let src = "";
    let hash = "";

    if (isCompartment) {
      const raw = typeof o.html === "string" ? o.html : (typeof o.src === "string" ? o.src : "");
      if (!raw || raw.length > COMPARTMENT_SRC_MAX) throw new Error("compartment needs html/src <= 512 KB");
      src = raw;
      providerLabel = "compartment";
    } else if (o.role) {
      if (!window.LT.Parts) throw new Error("core/parts.js missing");
      const sp = LT.Parts.parseRoleSpec(o.role, { v: o.v, needView: true, timeoutMs: o.timeoutMs });
      roleKey = sp.key;
      roleName = sp.role;
      roleV = sp.v;
      const res = await LT.Parts.resolveProvider(k, sp);
      if (!res.fallback && res.path) {
        const v = await k.db.verdict(res.path).catch(() => null);
        const text = await k.db.resolveText(res.path).catch(() => undefined);
        if (text) {
          providerPath = res.path.slice();
          providerLabel = "/" + providerPath.join("/");
          src = text;
          hash = (v && v.hash) || "";
        }
      }
      if (!src) {
        const fbSrc = LT.Parts.fallbackViewSrc(sp.role, sp.v);
        if (!fbSrc) throw new Error("no view provider or fallback for " + sp.key);
        fallback = true;
        providerPath = ["hub", "builtin", sp.role + "-v" + sp.v];
        providerLabel = "builtin:" + sp.key;
        src = fbSrc;
      }
    } else if (o.path) {
      const segs = toSegs(o.path);
      if (!(await k.canRun(segs))) throw new Error("view path must be a runnable /hub program");
      const v = await k.db.verdict(segs).catch(() => null);
      const text = await k.db.resolveText(segs).catch(() => undefined);
      if (!text) throw new Error("/" + segs.join("/") + " has no signed source");
      providerPath = segs;
      providerLabel = "/" + segs.join("/");
      src = text;
      hash = (v && v.hash) || "";
    } else {
      throw new Error("view requires role, path, or compartment");
    }

    if (parent.container && parent.container.style) {
      try {
        if (typeof getComputedStyle === "function" && getComputedStyle(parent.container).position === "static") {
          parent.container.style.position = "relative";
        }
      } catch {
        if (!parent.container.style.position) parent.container.style.position = "relative";
      }
      parent.container.style.overflow = "hidden";
    }
    const clipWrap = document.createElement("div");
    clipWrap.setAttribute("data-lt-view-box", "1");
    clipWrap.setAttribute("data-lt-view-id", vid);
    clipWrap.setAttribute("data-lt-view-app", providerLabel);
    clipWrap.style.cssText = "position:absolute;z-index:1;left:0;top:0;width:0;height:0;overflow:hidden;contain:strict;isolation:isolate;clip-path:inset(0);display:none;pointer-events:auto";
    parent.container.appendChild(clipWrap);

    const rec = {
      id: vid, parent, clipWrap, child: null, closed: false, lastGeom: o.geom || null,
      role: roleKey, roleName, roleV, path: providerPath, provider: providerLabel,
      fallback, compartment: isCompartment, props: o.props || {}, spec: o,
    };
    parent.views.set(vid, rec);

    const hostChain = [...(parent.hostChain || []), parent.app];
    const startChild = async (useSrc, usePath, useHash, isFb) => {
      const timeoutMs = Math.max(100, Math.min(20000, Number(o.timeoutMs) || (roleKey && !isFb ? 3000 : BOOT_TIMEOUT_MS)));
      const mounted = await mount(k, {
        path: usePath || ["hub", "compartment", vid],
        hash: useHash || "",
        src: useSrc,
        container: clipWrap,
        target: { view: true, props: rec.props },
        zeroPower: isCompartment,
        viewDepth: (parent.viewDepth || 0) + 1,
        hostChain: isCompartment ? null : hostChain,
        viewRole: roleKey,
        viewRec: rec,
        viewInfo: {
          id: vid,
          role: roleKey,
          props: rec.props,
          caller: { path: parent.app.path.slice(), name: parent.app.name, key: parent.app.key },
          compartment: isCompartment,
        },
        bootTimeoutMs: timeoutMs,
      });
      rec.child = mounted._guest;
      if (rec.lastGeom) updateViewGeometry(parent, rec, rec.lastGeom);
      return mounted;
    };

    try {
      await startChild(src, providerPath, hash, fallback);
    } catch (e) {
      // If a role view provider was slow or failed to start, automatically fall back to built-in view!
      if (roleKey && !fallback && window.LT.Parts) {
        const fbSrc = LT.Parts.fallbackViewSrc(roleName, roleV);
        if (fbSrc) {
          rec.fallback = true;
          rec.provider = "builtin:" + roleKey;
          rec.path = ["hub", "builtin", roleName + "-v" + roleV];
          clipWrap.setAttribute("data-lt-view-app", rec.provider);
          clipWrap.innerHTML = "";
          await startChild(fbSrc, rec.path, "", true);
          return { id: vid, role: roleName, v: roleV, provider: rec.provider, fallback: true, compartment: false };
        }
      }
      destroyView(parent, vid);
      throw e;
    }
    return { id: vid, role: roleName, v: roleV, provider: rec.provider, fallback: rec.fallback, compartment: isCompartment };
  }

  /** The same view for the system's own panels: { provider, on(type, fn), send(type, data), close() } or null. */
  async function hostView(k, el, o) {
    const r = await LT.Parts.resolveProvider(k, o.role, { v: o.v || 1, needView: true }), src = r && r.path && !r.fallback ? await k.db.resolveText(r.path).catch(() => null) : null;
    if (!src) return null;
    let early = false; const on = new Map(), id = "h" + (++viewSeq), sys = { path: ["hub", "sys"], name: "sys", key: "hub/sys" }, vd = await k.db.verdict(r.path).catch(() => null);
    const rec = { id, closed: false, role: o.role + "@" + (o.v || 1), parent: { k, destroyed: false, host: (m) => { if (m.type === "ready") early = true; for (const fn of on.get(m.type) || []) try { fn(m.data); } catch (e) { console.error("view", e); } return true; } } };
    const m = await mount(k, { path: r.path, hash: (vd && vd.hash) || "", src, container: el, target: { view: true, props: o.props || {} }, viewDepth: 1, hostChain: [], viewRole: rec.role, viewRec: rec,
      viewInfo: { id, role: rec.role, props: o.props || {}, caller: sys, compartment: false }, bootTimeoutMs: 8000 });
    // What is said before the view stands is kept until it does.
    let wait = []; const say = (type, data) => send(m._guest, { t: "viewIn", type, data, sender: { from: sys.path, key: sys.key, role: rec.role, viewId: id } }), put = (type, data) => (wait ? (wait.push([type, data]), true) : say(type, data));
    const open = () => { const l = wait || []; wait = null; for (const x of l) say(...x); }; on.set("ready", [open]); if (early) open();
    return { provider: r.provider, fallback: false, on(t, fn) { on.set(t, [...(on.get(t) || []), fn]); }, send: put, close() { rec.closed = true; m.destroy(); } };
  }

  async function remountChildView(parent, vid) {
    const rec = parent.views && parent.views.get(vid);
    if (!rec || rec.closed) throw new Error("view closed");
    const geom = rec.lastGeom;
    const spec = Object.assign({}, rec.spec, { geom });
    destroyView(parent, vid);
    return mountChildView(parent, vid, spec);
  }

  async function sandboxOp(g, op, args, forCall) {
    const k = g.k;
    if (g.zeroPower) {
      if (op === "viewEmit") {
        const rec = g.viewRec;
        if (!rec || rec.closed || !rec.parent || rec.parent.destroyed) return false;
        const [type, data] = args;
        const sender = { from: ["compartment"], key: "compartment", role: null, viewId: rec.id, untrusted: true };
        return send(rec.parent, { t: "viewOut", vid: rec.id, type: String(type || "msg"), data, sender });
      }
      throw Object.assign(new Error("permission denied: Zero-power compartment"), { name: "PermissionDenied", kind: "compartment" });
    }
    if (op === "svc") {
      const [ns, methods, docs] = args;
      const name = String(ns || "").trim();
      if (name !== g.app.name) throw new Error("an app publishes only its own namespace: " + g.app.name);
      if (LT.Gate.isOsNamespace(name)) throw new Error("namespace reserved by the OS: " + name);
      if (methods == null) {
        if (pathMap(k).get(g.app.key) === g) pathMap(k).delete(g.app.key);
        if (owners.get(name) === g) {
          owners.delete(name);
          k.svc(name, null);
          if (LT.Gate.unregisterSvcOwner) LT.Gate.unregisterSvcOwner(k, name, g.app.path);
        }
        g.ns = null;
        return null;
      }
      pathMap(k).set(g.app.key, g);
      g.ns = name;
      // Do not let a second program with the same leaf name hijack an active owner's leaf namespace;
      // full-path dispatch via Parts/invokeByPath still reaches both cleanly.
      const prevOwner = owners.get(name);
      const hijacked = prevOwner && prevOwner !== g && !prevOwner.destroyed && prevOwner.k === k && prevOwner.app.key !== g.app.key;
      if (!hijacked) {
        const api = { _ltSandbox: true };
        for (const m of methods) api[String(m)] = (...a) => invoke(g, String(m), a, k._currentCallCtx || null);
        k.svc(name, api, docs || undefined);
        owners.set(name, g);
        if (LT.Gate.registerSvcOwner) LT.Gate.registerSvcOwner(k, name, g.app);
      }
      return true;
    }
    if (op === "drop") {
      const spec = args[0];
      const res = LT.Gate.setGuestDrop(k, g.app.path, spec);
      g.dropped = new Set(res.dropped);
      g.droppedReaches = res.reaches.slice();
      return { dropped: res.dropped, hasReach: res.reaches.length > 0 };
    }
    if (op === "use") {
      const lim = await LT.Gate.limitsFor(k, g.app);
      if (lim.zero || lim.deny.has("parts") || (g.dropped && g.dropped.has("parts"))) {
        throw Object.assign(new Error("permission denied: Shared parts"), { name: "PermissionDenied", kind: "parts" });
      }
      const [role, opts] = args;
      const info = await LT.Parts.useRole(k, role, opts, g.app.path);
      g.leases.add(info.leaseId);
      return info;
    }
    if (op === "useCall") {
      const lim = await LT.Gate.limitsFor(k, g.app);
      if (lim.zero || lim.deny.has("parts") || (g.dropped && g.dropped.has("parts"))) {
        throw Object.assign(new Error("permission denied: Shared parts"), { name: "PermissionDenied", kind: "parts" });
      }
      const spec = args[0] || {};
      const serving = LT.Gate.resolveServing(k, g.app, { forCall, hostChain: g.hostChain, viewRole: g.viewRole });
      const parentChain = [];
      for (const cf of serving) for (const x of cf.chain || []) parentChain.push(x);
      return LT.Parts.callRole(k, spec, g.app, parentChain);
    }
    if (op === "useRelease") {
      const lid = String(args[0] || "");
      g.leases.delete(lid);
      return LT.Parts.releaseLease(k, lid);
    }
    if (op === "viewMount") {
      const vid = "v" + (++viewSeq);
      return mountChildView(g, vid, args[0]);
    }
    if (op === "viewMsg") {
      const [vid, type, data] = args;
      const rec = g.views.get(String(vid || ""));
      if (!rec || rec.closed || !rec.child || rec.child.destroyed) throw new Error("view closed");
      const t = String(type || "");
      if (rec.role && window.LT.Parts && !(await LT.Parts.viewMsgAllowed(k, rec.role, "in", t))) {
        throw new Error("view message not in contract " + rec.role + ": " + t);
      }
      const sender = { from: g.app.path.slice(), key: g.app.key, role: rec.role || null, viewId: rec.id };
      return send(rec.child, { t: "viewIn", type: t, data, sender });
    }
    if (op === "viewEmit") {
      const rec = g.viewRec;
      if (!rec || rec.closed || !rec.parent || rec.parent.destroyed) return false;
      const [type, data] = args;
      const t = String(type || "");
      if (rec.role && window.LT.Parts && !(await LT.Parts.viewMsgAllowed(k, rec.role, "out", t))) {
        throw new Error("view message not in contract " + rec.role + ": " + t);
      }
      const sender = { from: g.app.path.slice(), key: g.app.key, role: rec.role || null, viewId: rec.id, untrusted: false };
      return send(rec.parent, { t: "viewOut", vid: rec.id, type: t, data, sender });
    }
    if (op === "viewFocus") {
      const rec = g.views.get(String(args[0] || ""));
      if (!rec || rec.closed || !rec.child || !rec.child.frame) return false;
      try { rec.child.frame.focus(); return true; } catch { return false; }
    }
    if (op === "viewClose") {
      return destroyView(g, String(args[0] || ""));
    }
    if (op === "viewRemount") {
      return remountChildView(g, String(args[0] || ""));
    }
    if (op === "module") {
      if (!window.LT.Parts) throw new Error("core/parts.js missing");
      const lim = await LT.Gate.limitsFor(k, g.app);
      if (lim.zero || lim.deny.has("parts") || lim.deny.has("read") || (g.dropped && (g.dropped.has("parts") || g.dropped.has("read")))) {
        throw Object.assign(new Error("permission denied: Shared parts"), { name: "PermissionDenied", kind: "parts" });
      }
      const [roleOrPath, opts] = args;
      const readCheck = async (segs) => {
        const ok = await LT.Gate.reachOk(k, g.app.path, segs, "read");
        if (!ok) throw Object.assign(new Error("permission denied: Reach"), { name: "PermissionDenied", kind: "reach" });
        if (lim.reach && Array.isArray(lim.reach.read) && !lim.reach.read.includes("*")) {
          const allowed = lim.reach.read.some((r) => {
            const rs = r === "@workspace" ? k.appStatePath(g.app.name) : toSegs(r);
            return rs.length <= segs.length && rs.every((x, i) => x === segs[i]);
          });
          if (!allowed) throw Object.assign(new Error("permission denied: Reach"), { name: "PermissionDenied", kind: "reach" });
        }
      };
      return LT.Parts.loadModuleBundle(k, roleOrPath, opts || {}, g.modPins, readCheck);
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
  const SANDBOX_OPS = new Set(["svc", "drop", "use", "useCall", "useRelease", "module", "viewMount", "viewMsg", "viewEmit", "viewFocus", "viewClose", "viewRemount", "reload", "targetFn"]);

  async function onRpc(g, m) {
    let ok = true;
    let value;
    try {
      const op = String(m.op || "");
      const forCall = m.forCall ? String(m.forCall) : null;
      const meta = {
        forCall,
        dropped: g.dropped,
        droppedReaches: g.droppedReaches,
        zeroPower: !!g.zeroPower,
        hostChain: g.hostChain || null,
        viewRole: g.viewRole || null,
      };
      value = SANDBOX_OPS.has(op)
        ? await sandboxOp(g, op, m.args || [], forCall)
        : await LT.Gate.exec(g.k, g.app, op, m.args, meta);
    } catch (e) {
      ok = false;
      value = errOut(e);
    }
    const msg = ok ? { t: "res", id: m.id, ok: true, value } : { t: "res", id: m.id, ok: false, error: value };
    if (!post(g, msg) && ok) post(g, { t: "res", id: m.id, ok: false, error: { message: "result could not be sent to the app" } });
  }

  function onSub(g, m) {
    if (g.zeroPower) return;
    const k = g.k;
    const sid = m.sid;
    const emit = (args) => send(g, { t: "ev", sid, args });
    let off = null;
    try {
      const okFrom = (pub) => !pub || !LT.Gate.hears || LT.Gate.hears(k, g.app.path, pub);
      if (m.kind === "on") {
        const ev = String(m.key || "");
        off = k.on(ev, (data) => { if (LT.Gate.eventOk(k, g.app, ev) && (ev !== "post" || okFrom(data && data.claim && data.claim.pub))) emit([cleanEvent(ev, data)]); });
      } else if (m.kind === "watch") {
        LT.Gate.reachOk(k, g.app.path, m.key, "read").then((ok) => {
          if (!ok || g.destroyed) return;
          const unwatch = k.db.watch(m.key, (p, pub, r) => { if (okFrom(pub)) emit([p, pub, r]); });
          if (typeof unwatch === "function") g.subs.set(sid, unwatch);
        }).catch((e) => console.error("sandbox watch", g.app.name, e));
        return;
      } else if (m.kind === "frames") {
        if (LT.Gate.isOsFrame && LT.Gate.isOsFrame(g.app.name)) return;
        off = k.frames.on(g.app.name, (peer, h, payload) => {
          const pub = (peer && peer.pub) || "";
          if (okFrom(pub)) emit([{ pub, traceid: (peer && (peer.traceid || peer.tid)) || "" }, h, payload]);
        });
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
      case "viewRect": {
        const rec = g.views && g.views.get(String(m.vid || ""));
        if (rec) updateViewGeometry(g, rec, m);
        return;
      }
      case "active": {
        g.lastActive = Date.now();
        return;
      }
      case "crash": {
        if (!g.zeroPower && window.LT && LT.Pkg && typeof LT.Pkg.noteCrash === "function") {
          LT.Pkg.noteCrash(g.k, g.app.path, g.app.hash, String((m.error && m.error.message) || "runtime crash"), false).catch(() => {});
        }
        return;
      }
      case "vetoRes": {
        const p = g.vetoWait && g.vetoWait.get(m.id);
        if (!p) return;
        g.vetoWait.delete(m.id);
        p(m.veto);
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
        if (g.views && g.views.size) {
          for (const rec of g.views.values()) if (rec.lastGeom) updateViewGeometry(g, rec, rec.lastGeom);
        }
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
    if (window.LT && LT.Lang && typeof LT.Lang.onAppLang === "function") {
      LT.Lang.onAppLang((appKey) => {
        for (const g of [...guests]) {
          if (g.destroyed || !g.app || !g.app.path || g.app.path.join("/") !== appKey) continue;
          LT.Lang.snapshotFor(g.app.path).then((lang) => {
            if (!g.destroyed) post(g, { t: "lang", lang });
          }).catch(() => {});
        }
      });
    }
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

  function guestHtml(pol, limits, zeroPower) {
    if (zeroPower) {
      const csp = [
        "default-src 'none'",
        "script-src 'unsafe-inline' 'unsafe-eval'",
        "style-src 'unsafe-inline'",
        "img-src data: blob:",
        "media-src data: blob:",
        "font-src data:",
        "connect-src 'none'",
        "worker-src 'none'",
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
    const net = pol.net !== "deny" && !(limits && (limits.zero || limits.deny.has("net")));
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
    const zeroPower = !!spec.zeroPower;
    const app = { path, name: path[path.length - 1] || "app", key: path.join("/"), hash: spec.hash || "", zeroPower };
    const pol = zeroPower ? { net: "deny" } : await LT.Gate.policy(k, path);
    const limits = zeroPower ? { zero: true, deny: new Set(), reach: { read: [], write: [] } } : await LT.Gate.limitsFor(k, app);
    await probeGpu();
    const modules = zeroPower ? [] : await guestModules(k);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", zeroPower ? COMPARTMENT_SANDBOX : SANDBOX);
    frame.setAttribute("allow", ALLOW);
    frame.title = zeroPower ? "compartment" : app.name;
    frame.style.cssText = "display:block;width:100%;height:100%;border:0;background:transparent";
    const g = {
      k, app, frame, container: spec.container, spec,
      subs: new Map(), invokes: new Map(), fns: [], seq: 0,
      ns: null, booted: false, destroyed: false, onReady: null, onFail: null,
      dropped: new Set(), droppedReaches: [], leases: new Set(), views: new Map(),
      modPins: new Map(), vetoWait: new Map(),
      mountedAt: Date.now(), lastActive: Date.now(),
      zeroPower, viewDepth: spec.viewDepth || 0,
      hostChain: spec.hostChain || null, viewRole: spec.viewRole || null, viewRec: spec.viewRec || null,
    };
    g.boot = {
      t: "boot", modules, src: spec.src, zeroPower,
      viewInfo: spec.viewInfo || null,
      app: zeroPower ? { path: [], name: "compartment", hash: "", compartment: true } : { path: path.slice(), name: app.name, hash: app.hash },
      target: zeroPower ? { view: true, props: (spec.viewInfo && spec.viewInfo.props) || {} } : packTarget(g, spec.target),
      id: zeroPower ? null : { pubHex: k.id.pubHex, traceid: k.id.traceid },
      config: zeroPower ? {} : k.config, env: env(spec.container), ops: zeroPower ? [] : LT.Gate.opNames(),
      lang: LT.Lang && LT.Lang.snapshotFor ? await LT.Lang.snapshotFor(path) : (LT.Lang && LT.Lang.snapshot ? LT.Lang.snapshot() : null),
    };
    const ready = new Promise((resolve, reject) => { g.onReady = resolve; g.onFail = reject; });
    const timer = setTimeout(() => g.onFail(new Error(app.name + " did not start")), spec.bootTimeoutMs || BOOT_TIMEOUT_MS);
    guests.add(g);
    if (spec.container.style) spec.container.style.overflow = "hidden";
    frame.srcdoc = guestHtml(pol, limits, zeroPower);
    spec.container.appendChild(frame);
    try { await ready; }
    catch (e) { destroy(g); throw e; }
    finally { clearTimeout(timer); }
    return { app: Object.assign({}, app), destroy: () => destroy(g), reload: () => remount(g), _guest: g };
  }

  function destroy(g) {
    if (g.destroyed) return;
    g.destroyed = true;
    guests.delete(g);
    if (g.views && g.views.size) {
      for (const vid of [...g.views.keys()]) destroyView(g, vid);
    }
    if (g.leases && g.leases.size && window.LT.Parts) {
      LT.Parts.releaseAllForCaller(g.k, [...g.leases]);
      g.leases.clear();
    }
    for (const off of g.subs.values()) { try { off(); } catch {} }
    g.subs.clear();
    for (const p of g.invokes.values()) p.reject(new Error(g.app.name + " closed"));
    g.invokes.clear();
    const same = (x) => x.k === g.k && x.app.path.join("/") === g.app.path.join("/");
    if (![...guests].some(same)) {
      if (window.LT.Gate && LT.Gate.release) LT.Gate.release(g.k, g.app.path).catch(() => {});
      if (window.LT.Gate && LT.Gate.clearGuestDrop) LT.Gate.clearGuestDrop(g.k, g.app.path);
      if (!g.zeroPower && window.LT.Pkg && typeof LT.Pkg.onGuestClosed === "function") {
        LT.Pkg.onGuestClosed(g.k, g.app.path).catch(() => {});
      }
    }
    if (g.vetoWait && g.vetoWait.size) {
      for (const res of g.vetoWait.values()) { try { res(false); } catch {} }
      g.vetoWait.clear();
    }
    if (pathMap(g.k).get(g.app.key) === g) pathMap(g.k).delete(g.app.key);
    if (g.ns && owners.get(g.ns) === g) {
      owners.delete(g.ns);
      if (window.LT.Gate && LT.Gate.unregisterSvcOwner) LT.Gate.unregisterSvcOwner(g.k, g.ns, g.app.path);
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
  function liveGuestsFor(k, path) {
    const key = toSegs(path).join("/");
    const out = [];
    for (const g of guests) if (!g.destroyed && g.k === k && g.app.key === key && !g.zeroPower) out.push(g);
    return out;
  }
  function isRunning(k, path) { return liveGuestsFor(k, path).length > 0; }
  function runningInfo(k, path) {
    const list = liveGuestsFor(k, path);
    if (!list.length) return { running: false, hidden: true, lastActive: 0, hashes: [] };
    let lastActive = 0;
    let allHidden = true;
    const hashes = [];
    for (const g of list) {
      if (g.lastActive > lastActive) lastActive = g.lastActive;
      if (g.app.hash) hashes.push(g.app.hash);
      const visDoc = typeof document !== "undefined" ? !document.hidden : false;
      const boxVis = g.frame && g.frame.isConnected && g.container && g.container.style.display !== "none"
        && (g.frame.offsetWidth > 0 || g.frame.offsetHeight > 0);
      if (visDoc && boxVis) allHidden = false;
    }
    return { running: true, hidden: allHidden, lastActive, hashes };
  }
  async function checkUpdateVeto(k, path, info) {
    const list = liveGuestsFor(k, path);
    for (const g of list) {
      const id = ++g.seq;
      const res = await new Promise((resolve) => {
        const t = setTimeout(() => { g.vetoWait.delete(id); resolve(false); }, 1500);
        g.vetoWait.set(id, (v) => { clearTimeout(t); resolve(v); });
        if (!send(g, { t: "updateCheck", id, info: info || {} })) {
          clearTimeout(t); g.vetoWait.delete(id); resolve(false);
        }
      });
      if (res === true || (res && typeof res === "object" && res.veto)) {
        return { veto: true, reason: (res && res.reason) || "unsaved work" };
      }
    }
    return { veto: false };
  }
  async function remountApp(k, path) {
    const list = liveGuestsFor(k, path);
    const out = [];
    for (const g of list) out.push(await remount(g));
    return out.length;
  }

  // ---- runs inside the frame (opaque origin); must not close over anything above ----------
  function guestMain() {
    "use strict";
    // Injected wallets belong to the host page only; lock them out of sandboxed app frames.
    try { Object.defineProperty(window, "ethereum", { value: undefined, writable: false, configurable: false }); } catch {}
    try {
      const stopWallet = (e) => { if (e && e.stopImmediatePropagation) e.stopImmediatePropagation(); };
      window.addEventListener("eip6963:announceProvider", stopWallet, true);
      window.addEventListener("eip6963:requestProvider", stopWallet, true);
    } catch {}
    const HOST = window.parent;
    const send = (m) => HOST.postMessage(Object.assign({ lt: 1 }, m), "*");
    const pending = new Map();
    const subs = new Map();
    const kb = new Set();
    const childViews = new Map(); // vid -> { listeners: Map<type, Set<cb>>, any: Set<cb>, closeLocal }
    const viewInListeners = new Map(); // type -> Set<cb> (when this frame IS an embedded view)
    const viewInAny = new Set();
    const modCache = new Map(); // bundleKey -> evaluated module exports (cached by hash)
    const updateVetoCbs = new Set();
    let seq = 0;
    let api = null;
    let K = null;
    let currentCaller = null;
    let bootOps = [];
    let lastActiveSent = 0;
    let bootedAt = Date.now();

    function errIn(e) {
      const err = new Error((e && e.message) || "failed");
      if (e && e.name) err.name = e.name;
      if (e && e.kind) err.kind = e.kind;
      return err;
    }
    function errOut(e) {
      return { message: String((e && e.message) || e || "failed"), name: (e && e.name) || "Error", kind: (e && e.kind) || "" };
    }
    function rpc(op, args, forCall) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          const msg = { t: "rpc", id, op, args: args || [] };
          if (forCall) msg.forCall = forCall;
          send(msg);
        } catch (e) { pending.delete(id); reject(e); }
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

    function measureBox(el) {
      if (!el || !el.isConnected) return { visible: false, rect: { left: 0, top: 0, width: 0, height: 0 }, clip: { left: 0, top: 0, right: 0, bottom: 0 } };
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") {
        return { visible: false, rect: { left: 0, top: 0, width: 0, height: 0 }, clip: { left: 0, top: 0, right: 0, bottom: 0 } };
      }
      const r = el.getBoundingClientRect();
      let cL = 0, cT = 0, cR = window.innerWidth, cB = window.innerHeight;
      let p = el.parentElement;
      while (p && p !== document.documentElement) {
        const ps = getComputedStyle(p);
        const ov = (ps.overflow || "") + " " + (ps.overflowX || "") + " " + (ps.overflowY || "");
        if (/(hidden|scroll|auto|clip)/.test(ov)) {
          const pr = p.getBoundingClientRect();
          if (pr.left > cL) cL = pr.left;
          if (pr.top > cT) cT = pr.top;
          if (pr.right < cR) cR = pr.right;
          if (pr.bottom < cB) cB = pr.bottom;
        }
        p = p.parentElement;
      }
      return {
        visible: r.width >= 1 && r.height >= 1 && cR > cL && cB > cT,
        rect: { left: r.left, top: r.top, width: r.width, height: r.height },
        clip: { left: cL, top: cT, right: cR, bottom: cB },
      };
    }

    function makeViewHost(info) {
      const listeners = viewInListeners;
      return {
        id: info ? info.id : null,
        role: info ? info.role : null,
        props: info ? info.props || {} : {},
        caller: info ? info.caller || null : null,
        compartment: !!(info && info.compartment),
        send: (type, data) => rpc("viewEmit", [String(type || "msg"), data]),
        on(type, cb) {
          if (typeof type === "function") { viewInAny.add(type); return () => viewInAny.delete(type); }
          const t = String(type || "");
          let set = listeners.get(t);
          if (!set) { set = new Set(); listeners.set(t, set); }
          set.add(cb);
          return () => { set.delete(cb); if (!set.size) listeners.delete(t); };
        },
      };
    }

    function makeScopedKernel(base, forCall) {
      const sk = {
        id: base.id,
        app: base.app,
        config: base.config,
        env: base.env,
        call: (ref, params) => rpc("call", [ref, params === undefined ? null : params], forCall),
        use: (role, opts) => makeUseHandle(role, opts, forCall),
        cameraOpen: (opts) => rpc("call", ["camera.open", opts || {}], forCall),
        peer: {
          send: (pub, frame, bytes, opts) => rpc("peer.send", [pub, frame, bytes == null ? null : bytes, opts || null], forCall),
          online: (pub) => rpc("peer.online", [pub], forCall),
        },
      };
      for (const op of bootOps) setIn(sk, op, (...a) => rpc(op, a, forCall));
      return sk;
    }

    async function makeUseHandle(role, opts, forCall) {
      const info = await rpc("use", [role, opts || {}], forCall);
      const handle = {
        leaseId: info.leaseId,
        role: info.role,
        v: info.v,
        provider: info.provider,
        path: info.path,
        fallback: !!info.fallback,
        fallbackReason: info.fallbackReason || null,
        methods: Array.isArray(info.methods) ? info.methods.slice() : [],
        events: Array.isArray(info.events) ? info.events.slice() : [],
        view: info.view || { in: [], out: [] },
        call: (method, params) => rpc("useCall", [{ leaseId: info.leaseId, method, params }], forCall),
        release: () => rpc("useRelease", [info.leaseId], forCall),
      };
      for (const m of handle.methods) {
        if (handle[m] === undefined) handle[m] = (params) => handle.call(m, params);
      }
      return handle;
    }

    async function mountEmbeddedView(el, opts) {
      if (!el || typeof el.getBoundingClientRect !== "function") throw new TypeError("view needs a DOM element");
      const o = opts && typeof opts === "object" ? opts : {};
      const geom = measureBox(el);
      const spec = Object.assign({}, o, { geom });
      const info = await rpc("viewMount", [spec]);
      const vid = info.id;
      const listeners = new Map();
      const any = new Set();
      let closed = false;
      let raf = 0;

      const pushRectNow = () => {
        raf = 0;
        if (closed) return;
        if (!el.isConnected) { handle.close(); return; }
        const g = measureBox(el);
        send({ t: "viewRect", vid, visible: g.visible, rect: g.rect, clip: g.clip });
      };
      const scheduleRect = () => {
        if (closed || raf) return;
        raf = requestAnimationFrame(pushRectNow);
      };
      const ro = typeof ResizeObserver === "function" ? new ResizeObserver(scheduleRect) : null;
      if (ro) {
        try { ro.observe(el); ro.observe(document.body); } catch {}
      }
      const mo = typeof MutationObserver === "function" ? new MutationObserver(() => {
        if (!el.isConnected) handle.close();
        else scheduleRect();
      }) : null;
      if (mo) {
        try { mo.observe(document.body, { childList: true, subtree: true }); } catch {}
      }
      window.addEventListener("scroll", scheduleRect, true);
      window.addEventListener("resize", scheduleRect);
      if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", scheduleRect);
        window.visualViewport.addEventListener("scroll", scheduleRect);
      }

      const cleanupLocal = () => {
        if (closed) return;
        closed = true;
        if (raf) cancelAnimationFrame(raf);
        if (ro) try { ro.disconnect(); } catch {}
        if (mo) try { mo.disconnect(); } catch {}
        window.removeEventListener("scroll", scheduleRect, true);
        window.removeEventListener("resize", scheduleRect);
        if (window.visualViewport) {
          window.visualViewport.removeEventListener("resize", scheduleRect);
          window.visualViewport.removeEventListener("scroll", scheduleRect);
        }
        childViews.delete(vid);
      };
      childViews.set(vid, { listeners, any, cleanupLocal });
      pushRectNow();

      const handle = {
        id: vid,
        role: info.role || null,
        v: info.v || null,
        provider: info.provider || "",
        fallback: !!info.fallback,
        compartment: !!info.compartment,
        send: (type, data) => rpc("viewMsg", [vid, String(type || "msg"), data]),
        on(type, cb) {
          if (typeof type === "function") { any.add(type); return () => any.delete(type); }
          const t = String(type || "");
          let set = listeners.get(t);
          if (!set) { set = new Set(); listeners.set(t, set); }
          set.add(cb);
          return () => { set.delete(cb); if (!set.size) listeners.delete(t); };
        },
        sync: () => pushRectNow(),
        focus: () => rpc("viewFocus", [vid]),
        remount: async () => {
          const next = await rpc("viewRemount", [vid]);
          pushRectNow();
          return next;
        },
        close: () => {
          if (closed) return Promise.resolve(false);
          cleanupLocal();
          return rpc("viewClose", [vid]).catch(() => false);
        },
      };
      return handle;
    }

    function evalModuleLocal(bundle) {
      if (modCache.has(bundle.bundleKey)) return modCache.get(bundle.bundleKey);
      const fileMap = bundle.files || {};
      const evaluated = new Map();
      const normJoin = (fromPath, rel) => {
        const r = String(rel || "").trim();
        if (!r) throw new Error("empty require path");
        const out = r.startsWith("/") ? [] : fromPath.slice();
        for (const seg of r.split("/")) {
          if (!seg || seg === ".") continue;
          if (seg === "..") { if (!out.length) throw new Error("require escapes /hub"); out.pop(); continue; }
          out.push(seg);
        }
        const base = "/" + out.join("/");
        for (const cand of [base, base + ".js", base + ".json", base.replace(/\.js$/, "")]) {
          if (Object.prototype.hasOwnProperty.call(fileMap, cand)) return cand;
        }
        if (!r.startsWith("/") && !r.startsWith(".")) {
          const under = "/" + bundle.path.concat(r.split("/").filter(Boolean)).join("/");
          for (const cand of [under, under + ".js", under + ".json"]) {
            if (Object.prototype.hasOwnProperty.call(fileMap, cand)) return cand;
          }
        }
        throw new Error("module dependency not in signed closure: " + r);
      };
      const runFile = (fileKey, filePath, src, isJson) => {
        if (evaluated.has(fileKey)) return evaluated.get(fileKey).exports;
        if (isJson) {
          const parsed = JSON.parse(src);
          evaluated.set(fileKey, { exports: parsed });
          return parsed;
        }
        const mod = { exports: {} };
        evaluated.set(fileKey, mod);
        const req = (rel) => {
          const targetKey = normJoin(filePath, rel);
          const f = fileMap[targetKey];
          return runFile(targetKey, f.path, f.src, f.json);
        };
        const fn = new Function("exports", "module", "require", "LT", "kernel", src);
        const ret = fn(mod.exports, mod, req, window.LT, K);
        if (ret !== undefined && mod.exports && typeof mod.exports === "object" && Object.keys(mod.exports).length === 0) {
          mod.exports = ret;
        }
        return mod.exports;
      };
      const exp = runFile(bundle.key, bundle.path, bundle.mainSrc, false);
      if (Array.isArray(bundle.contractMethods) && bundle.contractMethods.length) {
        for (const m of bundle.contractMethods) {
          if (!exp || typeof exp[m] !== "function") throw new Error("module " + bundle.key + " missing contract method: " + m);
        }
      }
      modCache.set(bundle.bundleKey, exp);
      return exp;
    }

    function makeKernel(m) {
      if (m.zeroPower) {
        const vh = makeViewHost(m.viewInfo);
        return {
          id: null,
          app: Object.freeze({ path: [], name: "compartment", hash: "", compartment: true }),
          config: {},
          env: {
            kb: (m.env && m.env.kb) || 0,
            native: false,
            phone: !!(m.env && m.env.phone),
            gpu: { webgl2: false, webgpu: false },
          },
          viewHost: vh,
        };
      }
      bootOps = (m.ops || []).slice();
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
        use: (role, opts) => makeUseHandle(role, opts, null),
        module: async (roleOrPath, opts) => evalModuleLocal(await rpc("module", [roleOrPath, opts || {}])),
        view: (el, opts) => mountEmbeddedView(el, opts),
        compartment: (el, opts) => mountEmbeddedView(el, Object.assign({}, opts || {}, { compartment: true })),
        drop: (capsOrSpec) => rpc("drop", [capsOrSpec]),
        onBeforeUpdate(cb) {
          if (typeof cb !== "function") throw new TypeError("onBeforeUpdate needs fn");
          updateVetoCbs.add(cb);
          return () => updateVetoCbs.delete(cb);
        },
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
      Object.defineProperty(k, "caller", { get: () => currentCaller, enumerable: true });
      if (m.viewInfo) k.viewHost = makeViewHost(m.viewInfo);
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
      k.looksLikeHubProgram = (p) => { const s = segs(p), gh = [...k.trust.activityHome(), "gh"]; return s[0] === "hub" ? s.length >= 2 : s.length >= gh.length + 2 && gh.every((x, i) => s[i] === x) && !s.some((x) => x.startsWith(".")); };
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
      const tgt = revive(m.target);
      if (m.viewInfo && tgt && typeof tgt === "object" && !Array.isArray(tgt)) tgt.view = K.viewHost;
      let ret;
      try {
        ret = /^\s*</.test(m.src) ? runHtml(m.src, container)
          : new Function("kernel", "container", "LT", "target", m.src)(K, container, window.LT, tgt);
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
          let prevCaller = currentCaller;
          try {
            const fn = api && api[m.m];
            if (typeof fn !== "function") throw new Error("unknown: " + m.m);
            const rawArgs = Array.isArray(m.args) ? m.args : [];
            let ctx = null;
            if (m.ctx && typeof m.ctx === "object") {
              ctx = Object.freeze({
                caller: Array.isArray(m.ctx.caller) ? Object.freeze(m.ctx.caller.slice()) : [],
                key: String(m.ctx.key || ""),
                chain: Array.isArray(m.ctx.chain) ? Object.freeze(m.ctx.chain.map((x) => Object.freeze(x.slice()))) : [],
                callId: String(m.ctx.callId || ""),
                role: m.ctx.role || null,
                kernel: makeScopedKernel(K, String(m.ctx.callId || "")),
              });
            }
            currentCaller = ctx;
            let p;
            try {
              p = ctx
                ? (rawArgs.length <= 1 ? fn.call(api, rawArgs[0], ctx) : fn.apply(api, rawArgs.concat(ctx)))
                : fn.apply(api, rawArgs);
            } finally {
              currentCaller = prevCaller;
            }
            out = { t: "invokeRes", id: m.id, ok: true, value: await p };
          } catch (err) {
            out = { t: "invokeRes", id: m.id, ok: false, error: errOut(err) };
          }
          try { send(out); }
          catch { send({ t: "invokeRes", id: m.id, ok: false, error: { message: "result could not be returned" } }); }
          return;
        }
        case "lang": {
          if (window.LT && LT.Lang && LT.Lang.adopt && m.lang) {
            LT.Lang.adopt(m.lang);
            try { window.dispatchEvent(new CustomEvent("lt-lang", { detail: { code: LT.Lang.code() } })); } catch {}
          }
          return;
        }
        case "viewIn": {
          const t = String(m.type || "");
          const set = viewInListeners.get(t);
          if (set) for (const cb of [...set]) { try { cb(m.data, m.sender); } catch (err) { console.error(err); } }
          for (const cb of [...viewInAny]) { try { cb({ type: t, data: m.data, sender: m.sender }); } catch (err) { console.error(err); } }
          return;
        }
        case "viewOut": {
          const cv = childViews.get(String(m.vid || ""));
          if (!cv) return;
          const t = String(m.type || "");
          const set = cv.listeners.get(t);
          if (set) for (const cb of [...set]) { try { cb(m.data, m.sender); } catch (err) { console.error(err); } }
          for (const cb of [...cv.any]) { try { cb({ type: t, data: m.data, sender: m.sender }); } catch (err) { console.error(err); } }
          return;
        }
        case "env": applyEnv(m.env); return;
        case "config": if (K) K.config = m.config || {}; return;
        case "id": if (K && K.id) Object.assign(K.id, m.id || {}); return;
        case "pad": onPad(m); return;
        case "input": onInput(m.input); return;
        case "updateCheck": {
          let veto = false;
          for (const cb of [...updateVetoCbs]) {
            try {
              const r = await cb(m.info || {});
              if (r === false || r === true || (r && typeof r === "object" && r.veto)) {
                veto = (r && typeof r === "object") ? r : { veto: true, reason: "unsaved work" };
                break;
              }
            } catch {}
          }
          send({ t: "vetoRes", id: m.id, veto });
          return;
        }
      }
    });
    const noteAct = () => { const now = Date.now(); if (now - lastActiveSent > 5000) { lastActiveSent = now; send({ t: "active" }); } };
    window.addEventListener("pointerdown", noteAct, true);
    window.addEventListener("keydown", noteAct, true);
    window.addEventListener("error", (ev) => {
      if (Date.now() - bootedAt <= 20000) send({ t: "crash", error: errOut(ev.error || ev.message || "error") });
    });
    window.addEventListener("unhandledrejection", (ev) => {
      if (Date.now() - bootedAt <= 20000) send({ t: "crash", error: errOut(ev.reason || "unhandledrejection") });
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
    Sandbox: {
      mount, hostView, unmount, pad, input, gpu: probeGpu, env, guestByPath, invokeByPath,
      isRunning, runningInfo, checkUpdateVeto, remountApp,
      GUEST_MODULES: GUEST_MODULES.slice(),
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/sandbox.js", __lt_core_sandbox);
})();
