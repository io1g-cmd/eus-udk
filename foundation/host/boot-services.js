// Service host only. The shared boot page calls LT.hostBoot and does not name these programs.
(function __lt_host_services() {
  const LEGACY_SERVICE_ROWS = {
    signal: ["hub", "engine", "port", "foundation", "signal"],
    push: ["hub", "engine", "port", "foundation", "push"],
  };
  const FOUNDATION_PROCEDURES = ["hub", "engine", "port", "foundation", "procedures"];
  const MANAGER = ["hub", "engine", "port", "foundation"];
  const DASH_ABOUT = "A community voting node: members, procedure packages, and submissions. Needs a service host.";
  const DASH_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1a73e8"/>'
    + '<path d="M8 20V10l8-4 8 4v10l-8 4zM16 14v10" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CATALOG = {
    "hub/engine/port/foundation/signal": {
      app: "hub/engine/port/foundation/signal.js",
      data: [{
        rel: "foundation/euss-protocol.js",
        tail: [".pkg", "protocol"],
        bag: "foundation/euss-protocol.js",
        local: ["app", "hub", "engine", "port", "foundation", "signal", "protocol"],
      }],
    },
    "hub/engine/port/foundation/push": {
      app: "hub/engine/port/foundation/push.js",
      data: [{
        rel: "foundation/push-svc.js",
        tail: [".pkg", "engine"],
        bag: "foundation/push-svc.js",
        local: ["app", "hub", "engine", "port", "foundation", "push", "engine"],
      }],
    },
  };

  function rowsOf(cfg) {
    const out = [];
    const src = cfg && typeof cfg === "object" ? cfg : {};
    for (const key of Object.keys(src)) {
      const val = src[key];
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      let path = Array.isArray(val.path) ? val.path.map(String).filter(Boolean) : null;
      if (!path && Array.isArray(LEGACY_SERVICE_ROWS[key])) path = LEGACY_SERVICE_ROWS[key].slice();
      if (!path || path[0] !== "hub" || path.length < 2) continue;
      out.push({ key: key, path: path, enabled: val.enabled !== false, port: Number(val.port) || 0 });
    }
    return out;
  }
  function same(a, b) { return a.join("/") === b.join("/"); }
  function hostRoot() {
    try {
      const path = require("node:path");
      return path.resolve(process.env.EUS_HOST_DIR || "", "..", "..");
    } catch (e) { return ""; }
  }
  async function pinFile(db, root, rel, segs, meta) {
    let src = "";
    const bag = window.__EUS_HOST_FILES;
    if (bag && typeof bag[rel] === "string") src = bag[rel];
    if (!src) {
      try { src = require("node:fs").readFileSync(require("node:path").join(root, rel), "utf8"); } catch (e) { return; }
    }
    const U = window.LT && LT.U;
    if (!U) return;
    const cur = await db.resolveText(segs).catch(() => undefined);
    if (cur === src) return;
    await db.write(segs, U.utf8(src), meta || { kind: "sys-code" });
  }
  async function pinApp(db, root, rel, meta) {
    let src = "";
    try { src = require("node:fs").readFileSync(require("node:path").join(root, rel), "utf8"); } catch (e) { return; }
    const a = src.indexOf("{");
    const b = src.lastIndexOf("}");
    if (a < 0 || b <= a) return;
    const body = src.slice(a + 1, b);
    const segs = rel.replace(/\.js$/, "").split("/");
    const U = window.LT && LT.U;
    if (!U) return;
    const cur = await db.resolveText(segs).catch(() => undefined);
    if (cur !== body) {
      const name = segs.slice(1).join("/");
      const base = (window.LT && LT.appSeedMeta) ? LT.appSeedMeta(name) : { kind: "app", name: segs[segs.length - 1] };
      await db.write(segs, U.utf8(body), Object.assign({}, base, meta || {}));
    }
    return segs;
  }
  async function pin(db) {
    const root = hostRoot();
    if (!root || !db) return;
    const U = window.LT && LT.U;
    const sys = (window.LT && LT.PATHS && LT.PATHS.SYS_CODE) || ["hub", "sys"];
    for (const rel of (window.LT && LT.RUNTIME_MODULES) || []) {
      await pinFile(db, root, rel, sys.concat(rel.split("/")), { kind: "sys-code" });
    }
    await pinApp(db, root, "hub/poc/worldtalk.js");
    const dash = await pinApp(db, root, "hub/engine/port/foundation.js", {
      kind: "app", name: "foundation", description: DASH_ABOUT, icon: ".icon",
    });
    if (dash && U) {
      const iconSegs = dash.concat([(window.LT && LT.PKG_ICON) || ".icon"]);
      const cur = await db.resolveText(iconSegs).catch(() => undefined);
      if (cur !== DASH_ICON) await db.write(iconSegs, U.utf8(DASH_ICON), { kind: "icon", mime: "image/svg+xml" });
    }
    let cfg = null;
    try { cfg = db.local && await db.local.get(["os", "svc"]); } catch (e) { cfg = null; }
    const listed = rowsOf(cfg);
    const keys = listed.length ? listed.map((r) => r.path.join("/")) : Object.keys(CATALOG);
    const seen = {};
    for (const key of keys) {
      const spec = CATALOG[key];
      if (!spec || seen[key]) continue;
      seen[key] = 1;
      const need = (spec.data || []).map((d) => d.tail.join("/"));
      const segs = await pinApp(db, root, spec.app, need.length ? { need } : null);
      if (!segs) continue;
      for (const d of spec.data || []) {
        await pinFile(db, root, d.rel, segs.concat(d.tail), { kind: "data" });
      }
    }
  }
  async function start(kernel) {
    const info = await kernel.call("device.info").catch(() => null);
    const caps = (info && info.capabilities) || [];
    if (!caps.includes("svc")) return;
    let cfg = await kernel.local.get(["os", "svc"]).catch(() => null);
    const envPort = Number((typeof process !== "undefined" && process.env && process.env.EUSS_PORT) || 0) || 0;
    if (!cfg) {
      const port = envPort || 3793;
      cfg = {
        signal: { enabled: true, port: port, path: LEGACY_SERVICE_ROWS.signal.slice() },
        push: { enabled: true, allowSandboxWithoutDeviceCheck: true, path: LEGACY_SERVICE_ROWS.push.slice() },
      };
      await kernel.local.set(["os", "svc"], cfg);
    } else if (envPort && cfg.signal && Number(cfg.signal.port) !== envPort) {
      cfg.signal = Object.assign({}, cfg.signal, { enabled: cfg.signal.enabled !== false, port: envPort });
      await kernel.local.set(["os", "svc"], cfg);
    }
    if (!cfg.push) {
      cfg.push = { enabled: true, allowSandboxWithoutDeviceCheck: true, path: LEGACY_SERVICE_ROWS.push.slice() };
      await kernel.local.set(["os", "svc"], cfg);
    }
    const root = hostRoot();
    const rows = rowsOf(cfg).filter((r) => r.enabled);
    let signalPort = envPort || 3793;
    let signalOn = false;
    let desk = false;
    for (const row of rows) {
      const spec = CATALOG[row.path.join("/")];
      if (spec && root) {
        const segs = await pinApp(kernel.db, root, spec.app);
        for (const d of (spec && spec.data) || []) {
          let text = window.__EUS_HOST_FILES && window.__EUS_HOST_FILES[d.bag];
          if (!text) {
            try { text = require("node:fs").readFileSync(require("node:path").join(root, d.rel), "utf8"); } catch (e) { text = ""; }
          }
          if (text && segs) {
            await kernel.db.writeText(segs.concat(d.tail), text, { kind: "data" });
            if (d.local && kernel.local) await kernel.local.set(d.local, text);
          }
        }
      }
      if (same(row.path.slice(0, -1), MANAGER)) desk = true;
      const arg = { name: row.key, path: row.path };
      if (row.port) arg.port = row.port;
      if (row.key === "signal" || same(row.path, LEGACY_SERVICE_ROWS.signal)) {
        signalOn = true;
        signalPort = row.port || signalPort;
        if (!arg.port) arg.port = signalPort;
      }
      await kernel.call("svc.start", arg);
    }
    if (signalOn) {
      const pinUrl = "ws://127.0.0.1:" + signalPort;
      await kernel.setConfig({ signals: [pinUrl] }).catch(() => {});
      await new Promise((r) => setTimeout(r, 2500));
    }
    if (!desk) return;
    try {
      const g = await kernel.call("foundation.groups.get");
      if (!g || !g.services || g.services.help !== false) await kernel.call("foundation.desk.ensureAgent");
    } catch (e) {}
  }

  window.LT = Object.assign(window.LT || {}, {
    LEGACY_SERVICE_ROWS: LEGACY_SERVICE_ROWS,
    FOUNDATION_PROCEDURES: FOUNDATION_PROCEDURES,
    hostBoot: { pin: pin, start: start },
  });
})();
