// core/parts.js — shared parts: versioned role contracts under /hub/contract/<role>/v<major>,
// signed meta.provides discovery, user defaults in desk.roles, on-demand start + idle stop via
// existing ensureApp/dropApp machinery, path-addressed dispatch (no leaf-name hijacking), and
// built-in fallbacks (LT.MapKit for map@1).
(function __lt_core_parts(){
  const CONTRACT_V = "eus.contract/1";
  const CONTRACT_ROOT = ["hub", "contract"];
  const DEFAULT_START_TIMEOUT_MS = 3000;
  const DEFAULT_CALL_TIMEOUT_MS = 5000;
  const DEFAULT_IDLE_MS = 30000;
  const ROLE_RE = /^[a-z][a-z0-9._-]{0,47}$/i;
  const unref = (t) => { if (t && typeof t.unref === "function") t.unref(); return t; };

  const BUILT_IN_CONTRACTS = {
    "map@1": {
      v: CONTRACT_V,
      role: "map",
      major: 1,
      minor: 2,
      methods: ["distance", "bounds", "info", "geocode", "reverse", "names", "name", "suggest", "route", "elevation", "show"],
      events: ["ready", "pick", "move", "select", "hover", "press", "longpress", "view", "names"],
      view: {
        in: ["setCenter", "setZoom", "setPins", "setRoute", "setRadius", "resize", "flyTo", "setLayer", "setMarkers", "setLines", "setAreas", "fit", "lockRotation"],
        out: ["ready", "pick", "move", "select", "error", "hover", "press", "longpress", "view", "names"],
      },
    },
    // Whoever has pictures, names or ways of a world: the map lays them on its own ground, and is whole without them.
    "mapsource@1": {
      v: CONTRACT_V, role: "mapsource", major: 1, minor: 0,
      methods: ["info", "tile", "search", "reverse", "route"], events: [], view: { in: [], out: [] },
    },
  };

  const toSegs = (p) => (Array.isArray(p) ? p : String(p || "").split(/[\n/]/)).map(String).filter(Boolean);
  const keyOf = (p) => toSegs(p).join("/");
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

  function parseRoleSpec(roleOrSpec, opts) {
    const o = obj(opts);
    let rawRole = "";
    let major = o.v != null ? Number(o.v) : NaN;
    let minor = o.minor != null ? Number(o.minor) : 0;
    if (typeof roleOrSpec === "string") {
      const s = roleOrSpec.trim();
      const at = s.indexOf("@");
      if (at > 0) {
        rawRole = s.slice(0, at).trim().toLowerCase();
        const ver = s.slice(at + 1).trim().split(".");
        if (!Number.isFinite(major)) major = Number(ver[0]);
        if (ver[1] != null && !o.minor) minor = Number(ver[1]) || 0;
      } else {
        rawRole = s.toLowerCase();
      }
    } else if (roleOrSpec && typeof roleOrSpec === "object") {
      return parseRoleSpec(roleOrSpec.role || "", Object.assign({}, roleOrSpec, o));
    }
    if (!ROLE_RE.test(rawRole)) throw new Error("invalid role name: " + rawRole);
    major = Number.isFinite(major) && major >= 1 ? Math.floor(major) : 1;
    minor = Number.isFinite(minor) && minor >= 0 ? Math.floor(minor) : 0;
    return {
      role: rawRole,
      v: major,
      minor,
      key: rawRole + "@" + major,
      timeoutMs: Math.max(50, Math.min(30000, Number(o.timeoutMs) || DEFAULT_START_TIMEOUT_MS)),
      callTimeoutMs: Math.max(50, Math.min(60000, Number(o.callTimeoutMs || o.timeoutMs) || DEFAULT_CALL_TIMEOUT_MS)),
      idleMs: o.idleMs != null ? Math.max(20, Number(o.idleMs) || DEFAULT_IDLE_MS) : DEFAULT_IDLE_MS,
      needView: !!o.needView,
    };
  }

  function contractPath(role, major) {
    return [...CONTRACT_ROOT, String(role || "").toLowerCase(), "v" + (Math.floor(Number(major) || 1))];
  }

  function normContract(raw, role, major) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.v !== CONTRACT_V) return null;
    const r = String(raw.role || role || "").trim().toLowerCase();
    const mj = Math.floor(Number(raw.major != null ? raw.major : major));
    if (!ROLE_RE.test(r) || !Number.isFinite(mj) || mj < 1) return null;
    const cleanList = (arr, max) => (Array.isArray(arr) ? arr.map((x) => String(x || "").trim()).filter((x) => x && x.length <= 64).slice(0, max || 64) : []);
    const vw = obj(raw.view);
    return {
      v: CONTRACT_V,
      role: r,
      major: mj,
      minor: Math.max(0, Math.floor(Number(raw.minor) || 0)),
      methods: cleanList(raw.methods, 64),
      events: cleanList(raw.events, 64),
      view: { in: cleanList(vw.in, 64), out: cleanList(vw.out, 64) },
    };
  }

  async function getContract(k, roleOrSpec, opts) {
    const spec = parseRoleSpec(roleOrSpec, opts);
    try {
      const p = contractPath(spec.role, spec.v);
      const doc = k && k.db ? await k.db.resolveJSON(p).catch(() => null) : null;
      const norm = normContract(doc, spec.role, spec.v);
      if (norm) return norm;
    } catch {}
    return BUILT_IN_CONTRACTS[spec.key] ? JSON.parse(JSON.stringify(BUILT_IN_CONTRACTS[spec.key])) : null;
  }

  function normProvides(meta) {
    const raw = meta && meta.provides;
    const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    const out = [];
    for (const item of list.slice(0, 16)) {
      if (typeof item === "string") {
        try {
          const sp = parseRoleSpec(item);
          out.push({ role: sp.role, v: sp.v, minor: sp.minor, view: true, methods: null });
        } catch {}
      } else if (item && typeof item === "object" && !Array.isArray(item)) {
        try {
          const sp = parseRoleSpec(item.role || "", item);
          out.push({
            role: sp.role,
            v: sp.v,
            minor: sp.minor,
            view: item.view !== false,
            methods: Array.isArray(item.methods) ? item.methods.map(String) : null,
          });
        } catch {}
      }
    }
    return out;
  }

  function compatible(prov, spec) {
    if (!prov || prov.role !== spec.role) return false;
    if (prov.v !== spec.v) return false;
    if ((prov.minor || 0) < (spec.minor || 0)) return false;
    if (spec.needView && prov.view === false) return false;
    return true;
  }

  // ---- per-kernel runtime state -------------------------------------------------------------
  const S = new WeakMap();
  function st(k) {
    let s = S.get(k);
    if (!s) {
      s = {
        providers: new Map(), // pathKey -> { path, refs: Set<leaseId>, onDemand, idleMs, timer, lastUsed }
        leases: new Map(),    // leaseId -> { id, spec, providerKey, path, fallback, callerPath, released }
        seq: 0,
        pathHandlers: new Map(), // pathKey -> { api, docs } (for Node / host-registered providers)
      };
      S.set(k, s);
    }
    return s;
  }

  function registerPathProvider(k, path, api, docs) {
    const segs = toSegs(path);
    const key = keyOf(segs);
    if (!key) return;
    if (api == null) { st(k).pathHandlers.delete(key); return; }
    st(k).pathHandlers.set(key, { path: segs, api, docs: docs || {} });
  }

  async function getDefaults(k) {
    const d = (k && typeof k.desk === "function") ? await k.desk().catch(() => ({})) : {};
    const raw = obj(d && d.roles);
    const out = {};
    for (const [rk, p] of Object.entries(raw)) {
      const segs = toSegs(p);
      if (segs.length >= 2 && segs[0] === "hub") out[String(rk).toLowerCase()] = segs;
    }
    return out;
  }

  async function setDefault(k, p) {
    const o = obj(p);
    const spec = parseRoleSpec(o.role || "", o);
    const cur = await getDefaults(k);
    if (o.path == null || o.path === "") {
      delete cur[spec.key];
      delete cur[spec.role];
      await k.writeDesk({ roles: cur });
      return { role: spec.role, v: spec.v, path: null };
    }
    const segs = toSegs(o.path);
    if (!(await k.canRun(segs))) throw new Error("provider must be a runnable /hub program");
    const meta = await k.db.meta(segs).catch(() => null);
    const provs = normProvides(meta);
    if (!provs.some((pr) => compatible(pr, spec))) {
      throw new Error("/" + segs.join("/") + " does not provide compatible " + spec.key);
    }
    cur[spec.key] = segs;
    await k.writeDesk({ roles: cur });
    return { role: spec.role, v: spec.v, path: segs };
  }

  async function candidatePaths(k) {
    const seen = new Map();
    const add = (p) => {
      const segs = toSegs(p);
      if (segs.length >= 2 && segs[0] === "hub") seen.set(keyOf(segs), segs);
    };
    try {
      for (const r of (await k.listInstall().catch(() => [])) || []) if (r && r.path) add(r.path);
    } catch {}
    const defs = await getDefaults(k);
    for (const segs of Object.values(defs)) add(segs);
    // Parts that come with EUS below another program (the Map's own source of online pictures)
    for (const m of (window.LT && LT.SEED_MODULES) || []) if ((LT.appSeedMeta(m) || {}).provides) add(["hub", ...String(m).split("/")]);
    if (k._hosts) for (const hk of k._hosts.keys()) add(hk.split("\n"));
    for (const key of st(k).pathHandlers.keys()) add(key);
    // Also discover direct signed nodes under /hub (e.g., pure shared modules not pinned on Start)
    try {
      const kids = await k.ledger.childrenOf(["hub"]).catch(() => []);
      const sysSeg = ((window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"])[1] || "sys";
      for (const c of kids) {
        if (!c || c.startsWith(".") || c === sysSeg || c === "contract") continue;
        add(["hub", c]);
      }
    } catch {}
    return [...seen.values()];
  }

  async function listProviders(k, roleOrSpec, opts) {
    const spec = parseRoleSpec(roleOrSpec, opts);
    const defs = await getDefaults(k);
    const defPath = defs[spec.key] || defs[spec.role] || null;
    const defKey = defPath ? keyOf(defPath) : "";
    const cands = await candidatePaths(k);
    const out = [];
    for (const segs of cands) {
      if (!(await k.canRun(segs).catch(() => false))) continue;
      const meta = await k.db.meta(segs).catch(() => null);
      const prov = normProvides(meta).find((pr) => compatible(pr, spec));
      if (!prov) continue;
      const key = keyOf(segs);
      out.push({
        path: segs,
        key,
        name: String((meta && meta.name) || segs[segs.length - 1]),
        role: prov.role,
        v: prov.v,
        minor: prov.minor,
        view: prov.view,
        methods: prov.methods,
        isDefault: key === defKey,
      });
    }
    out.sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || (b.minor - a.minor) || a.key.localeCompare(b.key));
    return out;
  }

  async function resolveProvider(k, roleOrSpec, opts) {
    const spec = parseRoleSpec(roleOrSpec, opts);
    const defs = await getDefaults(k);
    const asked = toSegs(obj(opts).path || obj(roleOrSpec).path);
    const defPath = asked.length ? asked : defs[spec.key] || defs[spec.role] || null;
    if (defPath && (await k.canRun(defPath).catch(() => false))) {
      const meta = await k.db.meta(defPath).catch(() => null);
      const prov = normProvides(meta).find((pr) => compatible(pr, spec));
      if (prov) {
        return {
          role: spec.role, v: spec.v, key: spec.key,
          fallback: false, provider: "/" + defPath.join("/"), path: defPath.slice(),
          minor: prov.minor, view: prov.view, default: true,
        };
      }
    }
    const provs = asked.length ? [] : await listProviders(k, spec);
    if (provs.length) {
      const p = provs[0];
      return {
        role: spec.role, v: spec.v, key: spec.key,
        fallback: false, provider: "/" + p.path.join("/"), path: p.path.slice(),
        minor: p.minor, view: p.view, default: p.isDefault,
      };
    }
    if (hasFallback(spec.role, spec.v)) {
      return {
        role: spec.role, v: spec.v, key: spec.key,
        fallback: true, provider: "builtin:" + spec.key, path: null,
        minor: 0, view: true, default: false,
      };
    }
    return {
      role: spec.role, v: spec.v, key: spec.key,
      fallback: false, provider: null, path: null,
      minor: 0, view: false, default: false,
    };
  }

  // ---- on-demand start & idle stop (reuses kernel.ensureApp / kernel.dropApp) ---------------
  function raceTimeout(promise, ms, label) {
    let t = 0;
    const timeout = new Promise((_, rej) => {
      t = unref(setTimeout(() => rej(new Error(label + " timed out (" + ms + "ms)")), ms));
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
  }

  async function ensureProvider(k, path, leaseId, spec) {
    const s = st(k);
    const segs = toSegs(path);
    const key = keyOf(segs);
    let entry = s.providers.get(key);
    if (entry && entry.timer) { clearTimeout(entry.timer); entry.timer = 0; }
    const hasPathHandler = s.pathHandlers.has(key);
    const hasSandboxGuest = !!(window.LT && LT.Sandbox && LT.Sandbox.guestByPath && LT.Sandbox.guestByPath(k, segs));
    const alreadyLive = hasPathHandler || hasSandboxGuest || (typeof k.live === "function" && k.live(segs));
    if (!alreadyLive) {
      const row = typeof k._installRow === "function" ? k._installRow(segs) : null;
      const permanentBg = !!(row && row.on && row.background);
      if (!entry) entry = { path: segs, key, refs: new Set(), onDemand: !permanentBg, idleMs: spec.idleMs, timer: 0, lastUsed: Date.now() };
      else { entry.onDemand = entry.onDemand || !permanentBg; entry.idleMs = Math.min(entry.idleMs, spec.idleMs); }
      s.providers.set(key, entry);
      try {
        await raceTimeout(k.ensureApp(segs), spec.timeoutMs, "provider /" + key);
      } catch (e) {
        if (!entry.refs.size) {
          s.providers.delete(key);
          if (typeof k.dropApp === "function") k.dropApp(segs).catch(() => {});
        }
        throw e;
      }
    } else if (!entry) {
      const row = typeof k._installRow === "function" ? k._installRow(segs) : null;
      const permanentBg = !!(row && row.on && row.background);
      entry = { path: segs, key, refs: new Set(), onDemand: !permanentBg && !hasPathHandler, idleMs: spec.idleMs, timer: 0, lastUsed: Date.now() };
      s.providers.set(key, entry);
    } else {
      entry.idleMs = Math.min(entry.idleMs, spec.idleMs);
    }
    entry.refs.add(leaseId);
    entry.lastUsed = Date.now();
    return entry;
  }

  function releaseLease(k, leaseId) {
    const s = st(k);
    const lease = s.leases.get(leaseId);
    if (!lease || lease.released) return false;
    lease.released = true;
    s.leases.delete(leaseId);
    if (!lease.providerKey) return true;
    const entry = s.providers.get(lease.providerKey);
    if (!entry) return true;
    entry.refs.delete(leaseId);
    entry.lastUsed = Date.now();
    if (entry.refs.size === 0 && entry.onDemand && !entry.timer) {
      entry.timer = unref(setTimeout(() => {
        entry.timer = 0;
        if (entry.refs.size > 0) return;
        s.providers.delete(entry.key);
        if (typeof k.dropApp === "function") k.dropApp(entry.path).catch(() => {});
      }, entry.idleMs || DEFAULT_IDLE_MS));
    }
    return true;
  }

  function releaseAllForCaller(k, leaseIds) {
    for (const id of leaseIds || []) releaseLease(k, id);
  }

  // ---- built-in fallbacks (map@1 → LT.MapKit) -----------------------------------------------
  function hasFallback(role, major) {
    return role === "map" && major === 1;
  }
  function haversineKm(a, b) {
    if (window.LT && LT.MapKit && typeof LT.MapKit.km === "function") return LT.MapKit.km(a, b);
    const R = 6371, r = Math.PI / 180;
    const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function fallbackCall(role, major, method, params) {
    if (role === "map" && major === 1) {
      const o = obj(params);
      if (method === "info") return { role: "map", v: 1, engine: "mapkit", mode: "2d", fallback: true };
      if (method === "distance") {
        const a = obj(o.a), b = obj(o.b);
        if (typeof a.lat !== "number" || typeof a.lng !== "number" || typeof b.lat !== "number" || typeof b.lng !== "number") {
          throw new Error("distance needs {a:{lat,lng}, b:{lat,lng}}");
        }
        return { km: haversineKm(a, b), fallback: true };
      }
      if (method === "bounds") {
        const c = obj(o.center);
        const lat = Number(c.lat) || 0, lng = Number(c.lng) || 0, km = Math.max(0.01, Number(o.km) || 1);
        const dLat = km / 111.32;
        const dLng = km / (111.32 * Math.max(0.01, Math.cos(lat * Math.PI / 180)));
        return { north: lat + dLat, south: lat - dLat, east: lng + dLng, west: lng - dLng, fallback: true };
      }
      if (method === "reverse") {
        const lat = Number(o.lat) || 0, lng = Number(o.lng) || 0;
        return { lat, lng, label: lat.toFixed(4) + ", " + lng.toFixed(4), fallback: true };
      }
      if (method === "geocode") {
        const m = String(o.q || "").trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
        if (m) return { lat: Number(m[1]), lng: Number(m[2]), label: m[0], fallback: true };
        return { ok: false, fallback: true };
      }
      if (method === "names") return { items: [], total: 0, tilesRead: 0, ms: 0, fallback: true };
      if (method === "name") return null;
      if (method === "suggest") return { ok: false, why: "map@1 provider not installed", fallback: true };
      if (method === "route") {
        const a = obj(o.from || o.a), b = obj(o.to || o.b);
        const km = haversineKm(a, b);
        return { kind: "great-circle", meters: Math.round(km * 1000), km: +km.toFixed(3), points: [{ lat: Number(a.lat) || 0, lng: Number(a.lng) || 0 }, { lat: Number(b.lat) || 0, lng: Number(b.lng) || 0 }], fallback: true };
      }
      if (method === "elevation") {
        const pts = Array.isArray(params) ? params : (Array.isArray(o.points) ? o.points : []);
        return { points: pts.slice(0, 512).map((p) => ({ lat: Number(p && p.lat) || 0, lng: Number(p && p.lng) || 0, elev: 0, isLand: false })), fallback: true };
      }
      throw new Error("unknown map@1 fallback method: " + method);
    }
    throw new Error("no built-in fallback for " + role + "@" + major);
  }

  /** Isolated guest source for the built-in map@1 fallback view (runs inside its own sandboxed frame). */
  function fallbackViewSrc(role, major) {
    if (role !== "map" || major !== 1) return null;
    return `
      const vh = kernel.viewHost || (target && target.view);
      const props = (vh && vh.props) || {};
      let center = (props.center && typeof props.center.lat === "number") ? { lat: props.center.lat, lng: props.center.lng } : { lat: 22.2819, lng: 114.1582 };
      let zoom = Number(props.zoom) || 13;
      let pins = Array.isArray(props.pins) ? props.pins.slice() : [];
      container.style.cssText = "position:relative;width:100%;height:100%;overflow:hidden;background:#e8eef2;font:12px system-ui,sans-serif;color:#1c1f24";
      let mk = null;
      const emit = (t, d) => { if (vh && vh.send) vh.send(t, d); };
      function paintOffline() {
        container.innerHTML = "";
        const wrap = document.createElement("div");
        wrap.setAttribute("data-mapkit-fallback", "1");
        wrap.style.cssText = "position:relative;width:100%;height:100%;background:linear-gradient(135deg,#dce8f0,#eef3f6);cursor:crosshair;user-select:none";
        wrap.innerHTML = '<div style="position:absolute;left:8px;top:8px;background:rgba(255,255,255,.9);padding:4px 8px;border-radius:8px;font-weight:600" data-coord></div>'
          + '<div style="position:absolute;right:8px;bottom:8px;background:rgba(255,255,255,.85);padding:2px 6px;border-radius:6px;font-size:11px">MapKit 2D fallback</div>';
        const coord = wrap.querySelector("[data-coord]");
        const drawCoord = () => { coord.textContent = center.lat.toFixed(4) + ", " + center.lng.toFixed(4) + " · z" + zoom + (pins.length ? " · " + pins.length + " pins" : ""); };
        drawCoord();
        wrap.onclick = (e) => {
          const r = wrap.getBoundingClientRect();
          const dx = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * (360 / Math.pow(2, zoom));
          const dy = (0.5 - (e.clientY - r.top) / Math.max(1, r.height)) * (180 / Math.pow(2, zoom));
          center = { lat: +(center.lat + dy).toFixed(5), lng: +(center.lng + dx).toFixed(5) };
          drawCoord();
          emit("pick", center);
        };
        container.appendChild(wrap);
      }
      async function boot() {
        if (LT && LT.MapKit && typeof LT.MapKit.view === "function" && props.useLeaflet !== false) {
          try {
            mk = await LT.MapKit.view(kernel, container, Object.assign({}, props, {
              center, zoom,
              onMove: (c) => { center = c; emit("move", c); },
            }));
          } catch { paintOffline(); }
        } else { paintOffline(); }
        emit("ready", { role: "map", v: 1, fallback: true, center, zoom });
      }
      if (vh && vh.on) {
        vh.on("setCenter", (d) => {
          if (d && typeof d.lat === "number" && typeof d.lng === "number") {
            center = { lat: d.lat, lng: d.lng };
            if (mk && mk.setView) mk.setView(center, d.zoom || zoom);
            else paintOffline();
            emit("move", center);
          }
        });
        vh.on("setZoom", (d) => {
          const z = Number(d && d.zoom != null ? d.zoom : d);
          if (Number.isFinite(z)) { zoom = z; if (mk && mk.setView) mk.setView(center, zoom); else paintOffline(); }
        });
        vh.on("setPins", (d) => {
          pins = Array.isArray(d && d.pins) ? d.pins : (Array.isArray(d) ? d : []);
          if (mk && mk.setPins) mk.setPins(pins); else paintOffline();
        });
        vh.on("resize", () => { if (mk && mk.resize) mk.resize(); });
      }
      boot();
    `;
  }

  // ---- use / call (with path-addressed dispatch, caller identity, pass-through & fallback) --
  async function useRole(k, roleOrSpec, opts, callerPath) {
    const spec = parseRoleSpec(roleOrSpec, opts);
    const contract = await getContract(k, spec);
    const res = await resolveProvider(k, spec, { path: obj(opts).path || obj(roleOrSpec).path });
    const s = st(k);
    const leaseId = "L" + (++s.seq);
    let fallback = res.fallback;
    let providerPath = res.path;
    let providerLabel = res.provider;
    let fallbackReason = res.fallback ? "absent" : null;

    if (!fallback && providerPath) {
      try {
        await ensureProvider(k, providerPath, leaseId, spec);
      } catch (e) {
        if (hasFallback(spec.role, spec.v)) {
          fallback = true;
          providerPath = null;
          providerLabel = "builtin:" + spec.key;
          fallbackReason = String((e && e.message) || "failed");
        } else {
          throw e;
        }
      }
    } else if (!fallback && !providerPath) {
      throw new Error("no provider or fallback for " + spec.key);
    }

    const lease = {
      id: leaseId,
      spec,
      providerKey: providerPath ? keyOf(providerPath) : null,
      path: providerPath ? providerPath.slice() : null,
      fallback,
      callerPath: callerPath ? toSegs(callerPath) : null,
      released: false,
    };
    s.leases.set(leaseId, lease);
    return {
      leaseId,
      role: spec.role,
      v: spec.v,
      provider: providerLabel,
      path: providerPath ? providerPath.slice() : null,
      fallback,
      fallbackReason,
      methods: contract ? contract.methods.slice() : [],
      events: contract ? contract.events.slice() : [],
      view: contract ? contract.view : { in: [], out: [] },
    };
  }

  async function invokeProviderPath(k, providerPath, method, params, ctx, timeoutMs) {
    const s = st(k);
    const segs = toSegs(providerPath);
    const key = keyOf(segs);
    const m = String(method || "").trim();
    if (!m || m.startsWith("_")) throw new Error("invalid method: " + m);
    // 1. Direct sandboxed guest matched by canonical full path (immune to leaf-name collision!)
    if (window.LT && LT.Sandbox && typeof LT.Sandbox.invokeByPath === "function") {
      const g = LT.Sandbox.guestByPath && LT.Sandbox.guestByPath(k, segs);
      if (g) {
        const callP = LT.Sandbox.invokeByPath(k, segs, m, params === undefined ? [] : [params], ctx);
        return timeoutMs ? raceTimeout(callP, timeoutMs, "/" + key + "." + m) : callP;
      }
    }
    // 2. Host/Node path-registered provider handler
    const h = s.pathHandlers.get(key);
    if (h && h.api && typeof h.api[m] === "function") {
      const callP = Promise.resolve().then(() => h.api[m](params, ctx));
      return timeoutMs ? raceTimeout(callP, timeoutMs, "/" + key + "." + m) : callP;
    }
    // 3. Fallback to kernel.svc leaf namespace ONLY if its registered owner matches this exact path
    const leaf = segs[segs.length - 1];
    const owner = window.LT && LT.Gate && LT.Gate.svcOwner ? LT.Gate.svcOwner(k, leaf) : null;
    if (!owner || owner.key === key) {
      const callP = k.call(leaf + "." + m, params, { _ctx: ctx });
      return timeoutMs ? raceTimeout(callP, timeoutMs, "/" + key + "." + m) : callP;
    }
    throw new Error("provider /" + key + " is not serving " + m);
  }

  async function callRole(k, p, callerApp, parentChain) {
    const o = obj(p);
    const s = st(k);
    const lease = o.leaseId ? s.leases.get(String(o.leaseId)) : null;
    if (o.leaseId && (!lease || lease.released)) throw new Error("role handle closed");
    const spec = lease ? lease.spec : parseRoleSpec(o.role || "", o);
    const method = String(o.method || "").trim();
    if (!method) throw new Error("parts.call requires method");
    const contract = await getContract(k, spec);
    if (contract && contract.methods.length && !contract.methods.includes(method)) {
      throw new Error("method '" + method + "' is not in contract " + spec.key);
    }
    const cleanParams = window.LT && LT.Gate && LT.Gate.stripSpoofedCaller
      ? LT.Gate.stripSpoofedCaller(o.params)
      : o.params;

    const isFallback = lease ? lease.fallback : !o.path;
    if (isFallback) {
      return fallbackCall(spec.role, spec.v, method, cleanParams);
    }
    const providerPath = lease ? lease.path : toSegs(o.path);
    const entry = s.providers.get(keyOf(providerPath));
    if (entry) entry.lastUsed = Date.now();

    const Gate = window.LT && LT.Gate;
    const calleeInfo = { path: providerPath.slice(), name: providerPath[providerPath.length - 1], key: keyOf(providerPath) };
    const callerInfo = callerApp
      ? { path: toSegs(callerApp.path || callerApp), name: callerApp.name || toSegs(callerApp.path || callerApp).slice(-1)[0], key: keyOf(callerApp.path || callerApp) }
      : { path: ["host"], name: "host", key: "host" };

    const { callId, ctx } = Gate ? Gate.beginServe(k, calleeInfo, callerInfo, parentChain || [], spec.key)
      : { callId: "0", ctx: { caller: callerInfo.path, key: callerInfo.key, chain: [callerInfo.path], callId: "0", role: spec.key } };
    try {
      return await invokeProviderPath(k, providerPath, method, cleanParams, ctx, o.timeoutMs || spec.callTimeoutMs);
    } catch (e) {
      // Do NOT hide PermissionDenied or explicit contract errors; only fall back on slow/timeout/transport failure!
      if (e && e.name === "PermissionDenied") throw e;
      if (hasFallback(spec.role, spec.v) && /timed out|closed|not serving|no svc/i.test(String(e && e.message || ""))) {
        return fallbackCall(spec.role, spec.v, method, cleanParams);
      }
      throw e;
    } finally {
      if (Gate) Gate.endServe(k, calleeInfo.key, callId);
    }
  }

  /** Host-side handle returned by kernel.use(role, opts) (for host / Node tests / shell). */
  async function makeHandle(k, roleOrSpec, opts, callerApp, parentChain) {
    const info = await useRole(k, roleOrSpec, opts, callerApp && callerApp.path);
    const handle = {
      leaseId: info.leaseId,
      role: info.role,
      v: info.v,
      provider: info.provider,
      path: info.path,
      fallback: info.fallback,
      fallbackReason: info.fallbackReason,
      methods: info.methods,
      events: info.events,
      view: info.view,
      call: (method, params) => callRole(k, { leaseId: info.leaseId, method, params }, callerApp, parentChain),
      release: () => releaseLease(k, info.leaseId),
    };
    for (const m of info.methods) {
      if (handle[m] === undefined) handle[m] = (params) => handle.call(m, params);
    }
    return handle;
  }

  /** Validate whether a view message type is allowed by a role's signed contract. */
  async function viewMsgAllowed(k, roleOrSpec, dir, type) {
    if (!roleOrSpec) return true; // direct path view without role contract
    const contract = await getContract(k, roleOrSpec);
    if (!contract || !contract.view) return true;
    const allow = dir === "out" ? contract.view.out : contract.view.in;
    if (!Array.isArray(allow) || !allow.length) return true;
    return allow.includes(String(type || ""));
  }

  // ---- shared modules ("裝": signed text + meta.need running inside caller, zero extra power) -
  const MODULE_SKIP_DOT = new Set([".icon", ".talk", ".rate", ".ask", ".round", ".settle"]);
  const isPathRef = (v) => Array.isArray(v) || (typeof v === "string" && (v.startsWith("/") || v.includes("/") || v.includes("\n")));
  async function sha256Hex(bytes) {
    const U = window.LT && window.LT.U;
    return U.hex(await U.sha256(bytes));
  }

  async function loadModuleBundle(k, roleOrPath, opts, sessionPins, readCheck) {
    const o = obj(opts);
    const s = st(k);
    const pins = sessionPins || (s.hostModPins || (s.hostModPins = new Map()));
    const U = window.LT && window.LT.U;
    const N = window.LT && window.LT.Node;
    let roleSpec = null;
    let basePath = null;
    let pinKey = "";

    if (isPathRef(roleOrPath)) {
      basePath = toSegs(roleOrPath);
      if (basePath[0] !== "hub" || basePath.length < 2) throw new Error("module path must live under /hub");
      pinKey = "path:" + keyOf(basePath);
    } else {
      roleSpec = parseRoleSpec(roleOrPath, o);
      pinKey = "role:" + roleSpec.key + ":" + roleSpec.minor;
    }

    if (!o.fresh && pins.has(pinKey)) {
      const pinned = pins.get(pinKey);
      if (readCheck) {
        await readCheck(pinned.path);
        for (const f of Object.values(pinned.files || {})) await readCheck(f.path);
      }
      return pinned;
    }

    let contract = null;
    if (roleSpec) {
      contract = await getContract(k, roleSpec);
      const res = await resolveProvider(k, roleSpec);
      if (!res || !res.path) throw new Error("no compatible module provider for " + roleSpec.key);
      basePath = res.path.slice();
    }

    const sys = (window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
    if (basePath.length >= sys.length && sys.every((seg, i) => basePath[i] === seg)) {
      throw new Error("cannot load system code as a shared module");
    }
    if (readCheck) await readCheck(basePath);

    const view = await k.db.view(basePath);
    const verdict = view && view.verdict;
    const bytes = view && view.bytes;
    if (!verdict || !verdict.hash || bytes === undefined) {
      throw new Error("module not found or body missing: /" + basePath.join("/"));
    }
    if ((await sha256Hex(bytes)) !== verdict.hash) {
      throw new Error("module hash mismatch: /" + basePath.join("/"));
    }
    const meta = verdict.meta ? obj(await k.blobs.getJSON(verdict.meta).catch(() => null)) : {};
    const curAbi = Number(window.LT && window.LT.BOOT_ABI) || 0;
    const needAbi = Number(meta.minAbi || meta.abi || 0);
    if (needAbi > 0 && curAbi > 0 && needAbi > curAbi) {
      throw new Error("module /" + basePath.join("/") + " requires core ABI " + needAbi + " (current " + curAbi + ")");
    }
    if (roleSpec) {
      const provs = normProvides(meta);
      if (!provs.some((pr) => compatible(pr, roleSpec))) {
        throw new Error("/" + basePath.join("/") + " does not provide compatible " + roleSpec.key);
      }
    }

    // Gather all files declared in signed meta.need closure (supports multi-file modules!)
    const files = {};
    const depHashes = [];
    const baseKey = basePath.join("\n");
    const entries = N ? N.closureOf(basePath, meta) : [{ path: basePath, tree: false }];
    const filePaths = new Map();
    for (const e of entries) {
      const ek = e.path.join("\n");
      if (ek === baseKey) continue;
      if (e.path[e.path.length - 1] === ((window.LT && LT.PKG_ICON) || ".icon")) continue;
      if (!e.tree) {
        filePaths.set(ek, e.path.slice());
      } else {
        await k.ledger.each(ek, (c) => {
          if (!c || !c.hash || !c.path) return;
          if (c.path !== ek && !c.path.startsWith(ek + "\n")) return;
          const rel = c.path.slice(ek.length + 1).split("\n").filter(Boolean);
          if (rel.some((seg) => MODULE_SKIP_DOT.has(seg))) return;
          filePaths.set(c.path, c.path.split("\n"));
        });
      }
    }
    for (const fSegs of [...filePaths.values()].sort((a, b) => a.join("/").localeCompare(b.join("/")))) {
      if (readCheck) await readCheck(fSegs);
      const fv = await k.db.view(fSegs);
      if (!fv || !fv.verdict || !fv.verdict.hash || fv.bytes === undefined) {
        const fm = fv && fv.verdict && fv.verdict.meta ? obj(await k.blobs.getJSON(fv.verdict.meta).catch(() => null)) : null;
        if (fm && fm.kind === "dir") continue;
        throw new Error("module dependency missing: /" + fSegs.join("/"));
      }
      const fMeta = fv.verdict.meta ? obj(await k.blobs.getJSON(fv.verdict.meta).catch(() => null)) : {};
      if (fMeta.kind === "dir") continue;
      if ((await sha256Hex(fv.bytes)) !== fv.verdict.hash) {
        throw new Error("module dependency hash mismatch: /" + fSegs.join("/"));
      }
      const fKey = "/" + fSegs.join("/");
      files[fKey] = { path: fSegs, hash: fv.verdict.hash, src: U.text(fv.bytes), json: fMeta.mime === "application/json" || fKey.endsWith(".json") };
      depHashes.push(fKey + ":" + fv.verdict.hash);
    }

    const bundle = {
      path: basePath.slice(),
      key: "/" + basePath.join("/"),
      hash: verdict.hash,
      bundleKey: verdict.hash + (depHashes.length ? "|" + depHashes.join(",") : ""),
      version: String(meta.version || ""),
      role: roleSpec ? roleSpec.role : null,
      v: roleSpec ? roleSpec.v : null,
      contractMethods: contract && Array.isArray(contract.methods) ? contract.methods.slice() : [],
      mainSrc: U.text(bytes),
      files,
    };
    pins.set(pinKey, bundle);
    return bundle;
  }

  /** Evaluate a signed module bundle inside the caller's own realm (gains zero extra power). */
  function evalModuleBundle(bundle, callerKernel, callerLT, cache) {
    if (cache && cache.has(bundle.bundleKey)) return cache.get(bundle.bundleKey);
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
      const tryKeys = [base, base + ".js", base + ".json", base.replace(/\.js$/, "")];
      for (const cand of tryKeys) if (Object.prototype.hasOwnProperty.call(fileMap, cand)) return cand;
      // Also allow relative to module root directory (sibling or child)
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
      const ret = fn(mod.exports, mod, req, callerLT, callerKernel);
      if (ret !== undefined && mod.exports && typeof mod.exports === "object" && Object.keys(mod.exports).length === 0) {
        mod.exports = ret;
      }
      return mod.exports;
    };
    const mainExports = runFile(bundle.key, bundle.path, bundle.mainSrc, false);
    if (Array.isArray(bundle.contractMethods) && bundle.contractMethods.length) {
      for (const m of bundle.contractMethods) {
        if (!mainExports || typeof mainExports[m] !== "function") {
          throw new Error("module " + bundle.key + " missing contract method: " + m);
        }
      }
    }
    if (cache) cache.set(bundle.bundleKey, mainExports);
    return mainExports;
  }

  async function loadModule(k, roleOrPath, opts) {
    const s = st(k);
    if (!s.hostModCache) s.hostModCache = new Map();
    const bundle = await loadModuleBundle(k, roleOrPath, opts, null, null);
    return evalModuleBundle(bundle, k, window.LT, s.hostModCache);
  }

  function mount(k) {
    k.svc("parts", {
      contract: (p) => getContract(k, obj(p).role || p, obj(p)),
      providers: (p) => listProviders(k, obj(p).role || p, obj(p)),
      defaults: () => getDefaults(k),
      setDefault: (p) => setDefault(k, p),
      resolve: (p) => resolveProvider(k, obj(p).role || p, obj(p)),
      use: (p) => useRole(k, obj(p).role || p, obj(p), obj(p)._by),
      call: (p) => {
        const o = obj(p);
        const caller = o._by ? { path: toSegs(o._by), name: toSegs(o._by).slice(-1)[0], key: keyOf(o._by) } : null;
        return callRole(k, o, caller, o._chain || []);
      },
      release: (p) => releaseLease(k, obj(p).leaseId || String(p || "")),
      moduleMeta: (p) => {
        const o = obj(p);
        return loadModuleBundle(k, o.path || o.role || p, o, null, null).then((b) => ({
          path: b.path, hash: b.hash, version: b.version, role: b.role, v: b.v, files: Object.keys(b.files),
        }));
      },
    }, {
      _hint: "shared parts: versioned role contracts (/hub/contract/<role>/v<major>), providers, user defaults (desk.roles), on-demand start & idle stop, built-in fallbacks",
      contract: { hint: "read signed role contract {role, v?}", sig: "<json>", readOnly: true },
      providers: { hint: "list compatible providers {role, v?, needView?}", sig: "<json>", readOnly: true },
      defaults: { hint: "user default provider per role (desk.roles)", sig: "", readOnly: true },
      setDefault: { hint: "set or clear user default provider {role, v?, path|null}", sig: "<json>" },
      resolve: { hint: "resolve provider or built-in fallback {role, v?, needView?}", sig: "<json>", readOnly: true },
      use: { hint: "acquire role handle and start provider on demand {role, v?, timeoutMs?, idleMs?}", sig: "<json>", readOnly: true },
      call: { hint: "call contract method on leased role provider {leaseId, method, params?}", sig: "<json>" },
      release: { hint: "release role lease (stops on-demand provider after idle)", sig: "<leaseId>", readOnly: true },
      moduleMeta: { hint: "inspect resolved signed shared module {role|path, v?}", sig: "<json>", readOnly: true },
    });
  }

  window.LT = Object.assign(window.LT || {}, {
    Parts: {
      mount,
      BUILT_IN_CONTRACTS,
      CONTRACT_V,
      CONTRACT_ROOT,
      DEFAULT_IDLE_MS,
      parseRoleSpec,
      contractPath,
      normContract,
      normProvides,
      getContract,
      listProviders,
      getDefaults,
      setDefault,
      resolveProvider,
      useRole,
      callRole,
      makeHandle,
      releaseLease,
      releaseAllForCaller,
      registerPathProvider,
      loadModuleBundle,
      evalModuleBundle,
      loadModule,
      fallbackCall,
      fallbackViewSrc,
      hasFallback,
      viewMsgAllowed,
      _state: st,
    },
  });
  if (window.LT && LT.registerSource) LT.registerSource("core/parts.js", __lt_core_parts);
})();
