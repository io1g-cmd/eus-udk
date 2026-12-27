// Service-host capabilities. Only this host advertises "svc".
// Files stay under EUS_DATA/services/<svc>/. Env returns only asked keys that match the allowlist.
"use strict";
const fs = require("fs");
const http = require("http");
const http2 = require("http2");
const os = require("os");
const path = require("path");

const ENV_OK = /^(APNS_[A-Z0-9_]+|DEVICECHECK_[A-Z0-9_]+|FCM_[A-Z0-9_]+|EUSS_[A-Z0-9_]+|EUS_DATA)$/;

function dataDir(opts) {
  const d = String((opts && opts.dataDir) || process.env.EUS_DATA || "").trim();
  if (d) return path.resolve(d);
  return path.join(os.tmpdir(), "eus-data");
}

function svcName(raw) {
  const name = String(raw || "").replace(/[^a-z0-9_-]/gi, "");
  if (!name || name !== String(raw || "")) throw new Error("svc name required");
  return name;
}

function svcRoot(root, name) {
  const dir = path.resolve(root, "services", svcName(name));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function under(root, rel) {
  const clean = String(rel || "data").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.split("/").some((p) => p === ".." || p === ".")) throw new Error("path outside service data");
  const abs = path.resolve(root, clean);
  const base = root.endsWith(path.sep) ? root : root + path.sep;
  if (abs !== root && !abs.startsWith(base)) throw new Error("path outside service data");
  return abs;
}

function attachServices(base, opts) {
  const root = dataDir(opts);
  const env = (opts && opts.env) || process.env;
  const listeners = new Map();
  const reports = new Map();
  const logs = new Map();
  const http2Pool = new Map();
  const HTTP2_CAP = 4;
  let seq = 0;
  const userOn = new Map();

  function fire(ev) {
    const fns = userOn.get(ev.type) || [];
    for (const fn of fns) { try { fn(ev); } catch (_) {} }
  }
  function logLine(svc, line) {
    const name = svcName(svc);
    const arr = logs.get(name) || [];
    const text = String(line || "").slice(0, 400);
    try { fs.appendFileSync(path.join(root, "host.log"), new Date().toISOString() + " " + name + " " + text + "\n"); } catch (_) {}
    arr.push({ t: Date.now(), line: text });
    if (arr.length > 200) arr.splice(0, arr.length - 200);
    logs.set(name, arr);
  }

  const methods = {
    "svc.ws.listen"(q) {
      try { fs.appendFileSync(path.join(root, "host.log"), new Date().toISOString() + " ws.listen " + (q && q.port) + "\n"); } catch (_) {}
      const port = Number(q && q.port) | 0;
      if (port < 0 || port > 65535) return Promise.reject(new Error("bad port"));
      const id = "ws" + (++seq);
      // Only WebSocket upgrades are served. A plain request must still get an answer, or a
      // reverse proxy holds a worker on it until its own timeout.
      const server = http.createServer((req, res) => {
        if (String(req.url || "").split("?")[0] === "/health") {
          const L = listeners.get(id);
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ ok: true, svc: q.svc || "", conns: L ? L.conns.size : 0 }));
          return;
        }
        res.writeHead(426, { "content-type": "text/plain", upgrade: "websocket", connection: "close" });
        res.end("websocket only");
      });
      let WebSocketServer;
      try { WebSocketServer = require("ws").WebSocketServer; }
      catch (_) {
        try { WebSocketServer = require(path.join(__dirname, "..", "node_modules", "ws")).WebSocketServer; }
        catch (e) { return Promise.reject(e); }
      }
      const wss = new WebSocketServer({ server, perMessageDeflate: false, maxPayload: 32 * 1024 });
      const conns = new Map();
      const stat = { opened: 0, bytes: 0 };
      let cseq = 0;
      wss.on("connection", (ws, req) => {
        const conn = id + ":" + (++cseq);
        stat.opened++;
        const ip = String((req && req.socket && req.socket.remoteAddress) || "").replace(/^::ffff:/, "");
        conns.set(conn, ws);
        fire({ type: "svc.ws", event: "open", id, conn, ip, svc: q.svc || "" });
        ws.on("message", (raw) => {
          const data = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
          stat.bytes += data.length;
          fire({ type: "svc.ws", event: "msg", id, conn, data, svc: q.svc || "" });
        });
        ws.on("close", () => {
          conns.delete(conn);
          fire({ type: "svc.ws", event: "close", id, conn, svc: q.svc || "" });
        });
        ws.on("error", () => { try { ws.close(); } catch (_) {} });
      });
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, process.env.EUSS_HOST || "127.0.0.1", () => {
          const bound = server.address().port;
          listeners.set(id, { id, port: bound, server, wss, conns, stat, svc: q.svc || "" });
          logLine(q.svc || "ws", "listen :" + bound);
          resolve({ id, port: bound });
        });
      });
    },
    "svc.ws.send"(q) {
      const conn = String(q && q.conn || "");
      const id = conn.split(":")[0];
      const L = listeners.get(id);
      const ws = L && L.conns.get(conn);
      if (!ws || ws.readyState !== 1) return Promise.resolve({ ok: false });
      ws.send(String(q.data == null ? "" : q.data));
      return Promise.resolve({ ok: true });
    },
    "svc.ws.close"(q) {
      const drop = (L, id) => {
        for (const ws of L.conns.values()) { try { ws.close(); } catch (_) {} }
        try { L.wss.close(); } catch (_) {}
        try { L.server.close(); } catch (_) {}
        listeners.delete(id);
      };
      const conn = q && q.conn;
      if (conn) {
        const id = String(conn).split(":")[0];
        const L = listeners.get(id);
        const ws = L && L.conns.get(conn);
        if (ws) try { ws.close(); } catch (_) {}
        return Promise.resolve({ ok: true });
      }
      if (q && q.svc && !q.id) {
        for (const [id, L] of [...listeners]) if (L.svc === q.svc) drop(L, id);
        return Promise.resolve({ ok: true });
      }
      const id = String(q && q.id || "");
      const L = listeners.get(id);
      if (!L) return Promise.resolve({ ok: false });
      drop(L, id);
      return Promise.resolve({ ok: true });
    },
    "svc.http2.request"(q) {
      const url = String(q && q.url || "");
      let u;
      try { u = new URL(url); } catch { return Promise.reject(new Error("bad url")); }
      if (u.protocol !== "https:") return Promise.reject(new Error("svc.http2.request allows https only"));
      const method = String(q.method || "POST").toUpperCase();
      const headers = q.headers && typeof q.headers === "object" ? q.headers : {};
      const timeoutMs = Math.max(1000, Math.min(60000, Number(q.timeoutMs) || 15000));
      const origin = u.origin;
      const mark = (line) => { try { fs.appendFileSync(path.join(root, "host.log"), new Date().toISOString() + " http2 " + line + "\n"); } catch (_) {} };
      mark("start");

      function slotOf() {
        let slot = http2Pool.get(origin);
        if (!slot) {
          slot = { session: null, active: 0, wait: [] };
          http2Pool.set(origin, slot);
        }
        return slot;
      }
      function liveSession() {
        const slot = slotOf();
        const cur = slot.session;
        if (cur && !cur.closed && !cur.destroyed) return cur;
        const session = http2.connect(origin);
        slot.session = session;
        const drop = () => { if (slot.session === session) slot.session = null; };
        session.on("error", drop);
        session.on("goaway", drop);
        session.on("close", drop);
        return session;
      }
      function acquire() {
        const slot = slotOf();
        if (slot.active < HTTP2_CAP) {
          slot.active++;
          return Promise.resolve();
        }
        return new Promise((res) => slot.wait.push(res));
      }
      function release() {
        const slot = http2Pool.get(origin);
        if (!slot) return;
        const next = slot.wait.shift();
        if (next) next();
        else slot.active = Math.max(0, slot.active - 1);
      }
      function send(session) {
        return new Promise((resolve, reject) => {
          let settled = false;
          let req = null;
          let sawHeaders = false;
          const finish = (fn, v) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            fn(v);
          };
          const timer = setTimeout(() => {
            mark("timeout");
            try { if (req) req.close(http2.constants.NGHTTP2_CANCEL); } catch (_) {}
            finish(reject, new Error("timeout"));
          }, timeoutMs);
          const hdrs = { ":method": method, ":path": u.pathname + u.search };
          for (const [k, v] of Object.entries(headers)) {
            const key = String(k).toLowerCase();
            if (key.startsWith(":")) continue;
            hdrs[key] = String(v);
          }
          try { req = session.request(hdrs); }
          catch (e) { finish(reject, e); return; }
          const chunks = [];
          let status = 0;
          let resHeaders = {};
          req.on("response", (h) => { sawHeaders = true; resHeaders = h || {}; status = Number(h && h[":status"]) || 0; });
          req.on("data", (c) => chunks.push(c));
          req.on("end", () => finish(resolve, { status, headers: resHeaders, body: Buffer.concat(chunks).toString("base64") }));
          req.on("error", (e) => {
            const err = e || new Error("http2");
            if (!sawHeaders) err.retryable = true;
            finish(reject, err);
          });
          if (q.body) req.write(Buffer.from(String(q.body), "base64"));
          req.end();
        });
      }
      const run = async (retried) => {
        await acquire();
        try {
          const session = liveSession();
          return await send(session);
        } catch (e) {
          if (!retried && e && e.retryable) {
            const slot = http2Pool.get(origin);
            if (slot && slot.session) {
              try { slot.session.close(); } catch (_) {}
              slot.session = null;
            }
            return await send(liveSession());
          }
          throw e;
        } finally {
          release();
        }
      };
      return run(false);
    },
    "svc.file.read"(q) {
      const dir = svcRoot(root, q && q.svc);
      const abs = under(dir, q && q.name);
      if (!fs.existsSync(abs)) return Promise.resolve({ text: "" });
      return Promise.resolve({ text: fs.readFileSync(abs, "utf8") });
    },
    "svc.file.write"(q) {
      const dir = svcRoot(root, q && q.svc);
      const abs = under(dir, q && q.name);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(q.text == null ? "" : q.text));
      return Promise.resolve({ ok: true });
    },
    "svc.env"(q) {
      const keys = Array.isArray(q && q.keys) ? q.keys : [];
      const out = {};
      for (const k of keys) {
        const name = String(k || "");
        if (!ENV_OK.test(name)) continue;
        if (name === "APNS_KEY_PEM" || name === "DEVICECHECK_KEY_PEM") {
          const pathKey = name.replace("_PEM", "_PATH");
          const file = env[pathKey];
          if (file && fs.existsSync(file)) out[name] = fs.readFileSync(file, "utf8");
          continue;
        }
        if (name === "FCM_SA_JSON") {
          const file = env.FCM_SA_PATH;
          if (file && fs.existsSync(file)) out[name] = fs.readFileSync(file, "utf8");
          continue;
        }
        if (env[name] != null) out[name] = String(env[name]);
      }
      return Promise.resolve(out);
    },
    "svc.report"(q) {
      const name = svcName(q && q.svc);
      reports.set(name, { svc: name, at: Date.now(), metrics: q.metrics || {} });
      return Promise.resolve({ ok: true });
    },
    "svc.log"(q) {
      if (q && q.line != null) {
        logLine(q.svc, q.line);
        return Promise.resolve({ ok: true });
      }
      const name = q && q.svc ? svcName(q.svc) : "";
      if (name) return Promise.resolve({ lines: (logs.get(name) || []).slice() });
      const all = [];
      for (const [svc, lines] of logs) all.push({ svc, lines: lines.slice(-40) });
      return Promise.resolve({ logs: all });
    },
    "bundle.read"(q) {
      const rel = String((q && q.path) || "").replace(/\\/g, "/");
      if (!rel || rel.split("/").some((p) => p === "..")) return Promise.resolve({ found: false });
      const roots = [];
      const add = (d) => { if (d) roots.push(path.resolve(String(d))); };
      add(process.env.EUS_LIBRARY);
      try {
        const note = path.join(root, "library.json");
        if (fs.existsSync(note)) add(JSON.parse(fs.readFileSync(note, "utf8")).dir);
      } catch (_) {}
      add(path.join(root, "library"));
      add(path.join(root, "knowledge"));
      const repo = path.resolve(__dirname, "..", "..");
      add(path.join(repo, "packs", "library"));
      add(path.join(repo, "packs", "knowledge"));
      const candidates = [path.resolve(rel), path.resolve(repo, rel), path.resolve(root, rel)];
      for (const abs of candidates) {
        if (!roots.some((base) => abs === base || abs.startsWith(base + path.sep))) continue;
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
        const buf = fs.readFileSync(abs);
        // A single base64 string past ~400KB segfaults this NW build (V8 microtask, address 0x9)
        // while the library catalog is seeded. Hand the bytes over by id instead.
        if (buf.length > 262144) return Promise.resolve({ found: true, raw: buf });
        return Promise.resolve({ found: true, b64: buf.toString("base64") });
      }
      return Promise.resolve({ found: false });
    },
    "svc.status"() {
      const listens = [];
      for (const L of listeners.values()) {
        listens.push({ id: L.id, port: L.port, conns: L.conns.size, opened: L.stat.opened, bytes: L.stat.bytes, svc: L.svc });
      }
      return Promise.resolve({
        listeners: listens,
        reports: [...reports.values()],
        logs: [...logs.entries()].map(([svc, lines]) => ({ svc, n: lines.length, tail: lines.slice(-8) })),
      });
    },
  };

  const origInvoke = base.invoke.bind(base);
  const origOn = base.on.bind(base);
  base.invoke = (method, params) => {
    if (method === "info") {
      return origInvoke("info").then((info) => {
        const caps = (info && info.capabilities) || [];
        if (!caps.includes("svc")) caps.push("svc");
        return Object.assign({}, info, { capabilities: caps });
      });
    }
    const fn = methods[method];
    if (fn) {
      try { return Promise.resolve(fn(params || {})); }
      catch (e) { return Promise.reject(e); }
    }
    return origInvoke(method, params);
  };
  base.on = (type, fn) => {
    if (String(type || "").startsWith("svc.")) {
      const arr = userOn.get(type) || [];
      arr.push(fn);
      userOn.set(type, arr);
      return () => { userOn.set(type, (userOn.get(type) || []).filter((f) => f !== fn)); };
    }
    return origOn(type, fn);
  };
  const origShutdown = base.shutdown.bind(base);
  base.shutdown = () => {
    for (const L of listeners.values()) {
      for (const ws of L.conns.values()) { try { ws.close(); } catch (_) {} }
      try { L.wss.close(); } catch (_) {}
      try { L.server.close(); } catch (_) {}
    }
    listeners.clear();
    for (const slot of http2Pool.values()) {
      try { if (slot.session) slot.session.close(); } catch (_) {}
    }
    http2Pool.clear();
    origShutdown();
  };
  return base;
}

module.exports = { attachServices, ENV_OK };
