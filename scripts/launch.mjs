// npm start (or: node scripts/launch.mjs) — Universal pure-EUS launcher.
// Zero extra downloads, zero pollution to EUS core: serves the repo over local HTTP, injects a
// binary WebSocket bridge for `window.EUSNative` in memory only, and opens EUS in a standalone
// system browser window. Pure web / static hosting without this launcher is 100% unaffected.
//
// Flags:
//   --port <n>       HTTP/WS port on 127.0.0.1 (default: 17817 — keep it: the browser keeps identity and data per address)
//   --p2p <path>     Custom P2P plugin module exporting createNativeHost(opts)
//                    (default: foundation/native-host.js — zero-dep Node TCP+UDP)
//   --pack <dir>     Serve a bundled hub pack directory under /__eus_pack/<slug>/ (repeatable)
//   --no-open        Start daemon without opening a browser window
//   --headless       Alias for --no-open (for always-on / server nodes)
//   --loopback       Advertise 127.0.0.1/::1 in P2P candidates (default: true)
import http from "http";
import crypto from "crypto";
import { existsSync, readFileSync, statSync } from "fs";
import { spawn } from "child_process";
import { basename, dirname, extname, join, resolve, sep } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

function flagVal(name) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}
function flagVals(name) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name && i + 1 < args.length) out.push(args[++i]);
  }
  return out;
}

const wantPort = Number(flagVal("--port") || 17817) || 17817;
const p2pPluginPath = flagVal("--p2p");
const noOpen = args.includes("--no-open") || args.includes("--headless");
const loopback = !args.includes("--no-loopback");
const token = crypto.randomBytes(24).toString("hex");

// Generic bundled pack mounts (--pack <dir>): read-only static mount under /__eus_pack/<slug>/
const packs = [];
for (let pi = 0; pi < flagVals("--pack").length; pi++) {
  const rawDir = flagVals("--pack")[pi];
  const dir = resolve(process.cwd(), rawDir);
  const manPath = join(dir, "manifest.json");
  if (!existsSync(manPath) || !statSync(dir).isDirectory()) {
    console.error("Pack missing manifest.json: " + dir);
    process.exit(1);
  }
  let man;
  try { man = JSON.parse(readFileSync(manPath, "utf8")); }
  catch (e) { console.error("Invalid pack manifest.json: " + dir, e.message); process.exit(1); }
  const prefix = Array.isArray(man.prefix) && man.prefix.length ? man.prefix.map(String) : ["hub"];
  const safeBase = basename(dir).replace(/[^a-z0-9_-]/gi, "") || ("p" + pi);
  const slug = `${safeBase}-${pi}`;
  packs.push({ slug, dir, prefix });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".bin": "application/octet-stream",
  ".gz": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
};

// Load P2P plugin (default: foundation/native-host.js).
async function loadP2P() {
  if (!p2pPluginPath) {
    const mod = require(join(root, "foundation", "native-host.js"));
    return mod.createNativeHost({ loopback, bin: true, udp: true });
  }
  const abs = resolve(process.cwd(), p2pPluginPath);
  const mod = await import(pathToFileURL(abs).href);
  const fn = mod.createNativeHost || (mod.default && mod.default.createNativeHost) || mod.default;
  if (typeof fn !== "function") throw new Error("P2P plugin must export createNativeHost(opts): " + abs);
  return await fn({ loopback, bin: true, udp: true });
}

// Minimal zero-dependency RFC 6455 WebSocket frame encoder/decoder.
function wsFrame(opcode, payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = buf.length;
  let hdr;
  if (len < 126) {
    hdr = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    hdr = Buffer.alloc(4);
    hdr[0] = 0x80 | opcode;
    hdr[1] = 126;
    hdr.writeUInt16BE(len, 2);
  } else {
    hdr = Buffer.alloc(10);
    hdr[0] = 0x80 | opcode;
    hdr[1] = 127;
    hdr.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([hdr, buf]);
}

function attachWs(sock, onText, onBin, onClose) {
  let buf = Buffer.alloc(0);
  let closed = false;
  const sendText = (obj) => {
    if (closed || sock.destroyed) return;
    sock.write(wsFrame(0x1, Buffer.from(JSON.stringify(obj), "utf8")));
  };
  const sendBin = (b) => {
    if (closed || sock.destroyed) return;
    sock.write(wsFrame(0x2, b));
  };
  const close = () => {
    if (closed) return;
    closed = true;
    try { sock.end(wsFrame(0x8, Buffer.alloc(0))); } catch (_) {}
    onClose();
  };
  sock.on("data", (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1];
      const op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let data = buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) {
        const mask = buf.subarray(off, off + 4);
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) out[i] = data[i] ^ mask[i & 3];
        data = out;
      }
      buf = buf.subarray(need);
      if (op === 0x8) { close(); return; }
      if (op === 0x9) { if (!sock.destroyed) sock.write(wsFrame(0xa, data)); continue; }
      if (op === 0x1) onText(data.toString("utf8"));
      else if (op === 0x2) onBin(data);
    }
  });
  sock.on("close", close);
  sock.on("error", close);
  return { sendText, sendBin, close };
}

// Binary wire for zero-base64 P2P frames: [1B tag=1][2B connLen LE][connId UTF-8][payload]
function packBinMsg(conn, bytes) {
  const idBuf = Buffer.from(String(conn), "utf8");
  const pay = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = Buffer.allocUnsafe(3 + idBuf.length + pay.length);
  out[0] = 1;
  out.writeUInt16LE(idBuf.length, 1);
  idBuf.copy(out, 3);
  pay.copy(out, 3 + idBuf.length);
  return out;
}

function unpackBinMsg(buf) {
  if (buf.length < 3 || buf[0] !== 1) return null;
  const idLen = buf.readUInt16LE(1);
  if (buf.length < 3 + idLen) return null;
  return {
    conn: buf.subarray(3, 3 + idLen).toString("utf8"),
    bytes: buf.subarray(3 + idLen),
  };
}

// Client-side bridge script served only by this launcher (never written into index.html).
function bridgeScript() {
  return `(function(){
  if (window.EUSNative) return;
  const tok = ${JSON.stringify(token)};
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const url = proto + "//" + location.host + "/__eus_p2p?t=" + encodeURIComponent(tok);
  const listeners = Object.create(null);
  const pending = new Map();
  const queue = [];
  const enc = new TextEncoder(), dec = new TextDecoder();
  let seq = 0, ws = null, ready = false;

  function emit(m) {
    const list = listeners[m.type];
    if (!list) return;
    for (const fn of [...list]) { try { fn(m); } catch (_) {} }
  }
  function flush() {
    while (ready && queue.length) ws.send(queue.shift());
  }
  function sendRaw(data) {
    if (ready) ws.send(data); else queue.push(data);
  }
  function connect() {
    ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { ready = true; flush(); };
    ws.onclose = () => {
      ready = false;
      for (const [, p] of pending) p.reject(new Error("bridge closed"));
      pending.clear();
      setTimeout(connect, 1000);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
        if (m.rid != null) {
          const p = pending.get(m.rid);
          if (p) { pending.delete(m.rid); m.err ? p.reject(new Error(m.err)) : p.resolve(m.res); }
        } else if (m.type) emit(m);
      } else {
        const u8 = new Uint8Array(ev.data);
        if (u8.length < 3 || u8[0] !== 1) return;
        const idLen = u8[1] | (u8[2] << 8);
        if (u8.length < 3 + idLen) return;
        const conn = dec.decode(u8.subarray(3, 3 + idLen));
        const bin = u8.subarray(3 + idLen);
        emit({ type: "p2p.msg", conn, bin });
      }
    };
  }
  connect();

  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const rid = ++seq;
      pending.set(rid, { resolve, reject });
      sendRaw(JSON.stringify({ rid, method, params }));
    });
  }
  function packBin(conn, bytes) {
    const id = enc.encode(String(conn));
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const out = new Uint8Array(3 + id.length + u8.length);
    out[0] = 1;
    out[1] = id.length & 255;
    out[2] = (id.length >> 8) & 255;
    out.set(id, 3);
    out.set(u8, 3 + id.length);
    return out;
  }

  window.EUSNative = {
    on(type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
      return () => { const a = listeners[type]; if (!a) return; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); };
    },
    invoke: (method, params) => rpc(method, params),
    p2p: {
      listen: () => rpc("p2p.listen", {}),
      dial: (conn, host, port, proto) => rpc("p2p.dial", { conn, host, port, proto }),
      send: (conn, b64) => { sendRaw(JSON.stringify({ method: "p2p.send", params: { conn, b64 } })); return true; },
      sendBin: (conn, bytes) => { sendRaw(packBin(conn, bytes)); return true; },
      close: (conn) => { sendRaw(JSON.stringify({ method: "p2p.close", params: { conn } })); },
    },
  };
})();`;
}

function openBrowser(url) {
  const plat = process.platform;
  const cands = plat === "win32"
    ? [
        join(process.env["PROGRAMFILES(X86)"] || "", "Microsoft/Edge/Application/msedge.exe"),
        join(process.env.PROGRAMFILES || "", "Microsoft/Edge/Application/msedge.exe"),
        join(process.env.PROGRAMFILES || "", "Google/Chrome/Application/chrome.exe"),
        join(process.env["PROGRAMFILES(X86)"] || "", "Google/Chrome/Application/chrome.exe"),
        join(process.env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe"),
        join(process.env.LOCALAPPDATA || "", "BraveSoftware/Brave-Browser/Application/brave.exe"),
      ]
    : plat === "darwin"
    ? [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      ]
    : ["google-chrome", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];

  for (const c of cands) {
    if (!c) continue;
    if (plat === "linux" || existsSync(c)) {
      try {
        const child = spawn(c, ["--app=" + url], { detached: true, stdio: "ignore" });
        child.unref();
        return true;
      } catch (_) {}
    }
  }
  // Fallback to default system browser.
  const cmd = plat === "win32" ? ["cmd", ["/c", "start", "", url]]
    : plat === "darwin" ? ["open", [url]]
    : ["xdg-open", [url]];
  try {
    const child = spawn(cmd[0], cmd[1], { detached: true, stdio: "ignore" });
    child.unref();
    return true;
  } catch (_) { return false; }
}

const nativeHost = await loadP2P();
const clients = new Set();

for (const ev of ["p2p.open", "p2p.close", "p2p.drain", "p2p.path"]) {
  nativeHost.on(ev, (m) => {
    for (const c of clients) c.sendText(m);
  });
}
nativeHost.on("p2p.msg", (m) => {
  if (m.bin) {
    const packed = packBinMsg(m.conn, m.bin);
    for (const c of clients) c.sendBin(packed);
  } else {
    for (const c of clients) c.sendText(m);
  }
});

// Never served, even to this machine.
const SECRET = /(^|\/)(\.|private\/|node_modules\/|foundation\/data\/)/i;

const server = http.createServer((req, res) => {
  res.setHeader("x-eus-launcher", "1");
  // A foreign name pointed at 127.0.0.1 must not read anything.
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) { res.writeHead(403); res.end(); return; }
  const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
  if (urlPath === "/__eus_native_bridge.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    res.end(bridgeScript());
    return;
  }
  if (packs.length && urlPath === "/__eus_packs.js") {
    const entries = packs.map((p) => ({ prefix: p.prefix, dir: `/__eus_pack/${p.slug}` }));
    const js = `(function(){window.LT=window.LT||{};var base=window.LT.BUNDLED_SOURCES||[{prefix:["hub","engine","knowledge"],dir:"packs/knowledge",lazy:true}];window.LT.BUNDLED_SOURCES=base.concat(${JSON.stringify(entries)});})();`;
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    res.end(js);
    return;
  }
  if (packs.length && urlPath.startsWith("/__eus_pack/")) {
    const rest = urlPath.slice("/__eus_pack/".length);
    const slash = rest.indexOf("/");
    const slug = slash >= 0 ? rest.slice(0, slash) : rest;
    const relPack = slash >= 0 ? rest.slice(slash + 1) : "";
    const pack = packs.find((p) => p.slug === slug);
    if (!pack || !relPack) { res.writeHead(404); res.end("Not found"); return; }
    const fullPack = resolve(pack.dir, relPack);
    const normRel = fullPack.slice(pack.dir.length + 1).replace(/\\/g, "/");
    if ((fullPack !== pack.dir && !fullPack.startsWith(pack.dir + sep)) || SECRET.test(normRel) || !existsSync(fullPack) || statSync(fullPack).isDirectory()) {
      res.writeHead(404); res.end("Not found"); return;
    }
    res.writeHead(200, { "content-type": MIME[extname(fullPack).toLowerCase()] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(readFileSync(fullPack));
    return;
  }
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const full = resolve(root, rel);
  if (!full.startsWith(root) || SECRET.test(full.slice(root.length + 1).replace(/\\/g, "/")) || !existsSync(full) || statSync(full).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  if (rel === "index.html") {
    const html = readFileSync(full, "utf8");
    const tag = '<script src="/__eus_native_bridge.js"></script>\n' + (packs.length ? '<script src="/__eus_packs.js"></script>\n' : "");
    const injected = html.replace(/<script\b/i, tag + "<script");
    res.writeHead(200, { "content-type": MIME[".html"], "cache-control": "no-store" });
    res.end(injected);
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(full)] || "application/octet-stream" });
  res.end(readFileSync(full));
});

server.on("upgrade", (req, sock) => {
  const u = new URL(req.url || "/", "http://127.0.0.1");
  const origin = req.headers.origin || "";
  const okOrigin = !origin || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  if (u.pathname !== "/__eus_p2p" || u.searchParams.get("t") !== token || !okOrigin) {
    sock.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    sock.destroy();
    return;
  }
  const key = req.headers["sec-websocket-key"];
  if (!key) { sock.destroy(); return; }
  const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  sock.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    "Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
  );
  sock.setNoDelay(true);
  let client;
  client = attachWs(
    sock,
    async (text) => {
      let m; try { m = JSON.parse(text); } catch (_) { return; }
      const { rid, method, params } = m;
      try {
        let res;
        if (method === "p2p.listen") res = await nativeHost.p2p.listen();
        else if (method === "p2p.dial") res = await nativeHost.p2p.dial(params.conn, params.host, params.port, params.proto);
        else if (method === "p2p.send") { nativeHost.p2p.send(params.conn, params.b64); return; }
        else if (method === "p2p.close") { nativeHost.p2p.close(params.conn); return; }
        else res = await nativeHost.invoke(method, params);
        if (rid != null) client.sendText({ rid, res });
      } catch (e) {
        if (rid != null) client.sendText({ rid, err: String(e && e.message || e) });
      }
    },
    (bin) => {
      const msg = unpackBinMsg(bin);
      if (msg) nativeHost.p2p.sendBin(msg.conn, msg.bytes);
    },
    () => { clients.delete(client); }
  );
  clients.add(client);
});

// Already running: open that one. A different port would look like an empty EUS.
server.on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  const url = `http://127.0.0.1:${wantPort}/`;
  http.get(url, (r) => {
    r.resume();
    if (r.headers["x-eus-launcher"]) { console.log("EUS is already running: " + url); if (!noOpen) openBrowser(url); process.exit(0); }
    console.error(`Port ${wantPort} is taken by another program. Close it, or use --port (your data stays with the old port).`); process.exit(1);
  }).on("error", () => process.exit(1));
});

server.listen(wantPort, "127.0.0.1", () => {
  const addr = server.address();
  const url = `http://127.0.0.1:${addr.port}/`;
  console.log(`EUS launcher ready: ${url}`);
  console.log(`P2P engine: ${p2pPluginPath || "built-in TCP+UDP (foundation/native-host.js)"}`);
  if (!noOpen) openBrowser(url);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    try { nativeHost.close && nativeHost.close(); } catch (_) {}
    server.close(() => process.exit(0));
  });
}
