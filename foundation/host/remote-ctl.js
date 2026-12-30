// Local-only control channel for scripts/eus-remote.sh. No secrets in logs or replies.
"use strict";
const net = require("net");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

let current = null;

function tokenOk(got, expect) {
  const a = Buffer.from(String(got || ""));
  const b = Buffer.from(String(expect || ""));
  if (a.length !== b.length || !a.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function serve(opts) {
  const dataDir = opts && opts.dataDir;
  if (!dataDir) throw new Error("dataDir");
  fs.mkdirSync(dataDir, { recursive: true });
  if (current) { try { current.stop(); } catch (_) {} }
  const token = crypto.randomBytes(24).toString("hex");
  const tokenPath = path.join(dataDir, "remote.token");
  const sockPath = path.join(dataDir, "remote.sock");
  const portPath = path.join(dataDir, "remote.port");
  fs.writeFileSync(tokenPath, token + "\n", { mode: 0o600 });
  fs.chmodSync(tokenPath, 0o600);
  try { fs.unlinkSync(sockPath); } catch (_) {}
  let handler = (opts && opts.handle) || (async () => ({ ok: false, error: "not ready" }));
  async function onLine(line) {
    let req;
    try { req = JSON.parse(String(line || "")); } catch (_) { return { ok: false, error: "bad json" }; }
    if (!req || !tokenOk(req.token, token)) return { ok: false, error: "denied" };
    try { return await handler(req); }
    catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 200) }; }
  }
  function attach(socket) {
    let buf = "";
    socket.on("data", (chunk) => {
      buf += chunk;
      const i = buf.indexOf("\n");
      if (i < 0) { if (buf.length > 65536) socket.destroy(); return; }
      const line = buf.slice(0, i);
      buf = "";
      onLine(line).then((res) => {
        try { socket.end(JSON.stringify(res) + "\n"); } catch (_) {}
      }).catch(() => { try { socket.end('{"ok":false,"error":"failed"}\n'); } catch (_) {} });
    });
  }
  const unix = net.createServer(attach);
  const tcp = net.createServer(attach);
  let readyN = 0;
  let readyOk, readyNo;
  const ready = new Promise((resolve, reject) => { readyOk = resolve; readyNo = reject; });
  const done = () => { if (++readyN === 2) readyOk(); };
  unix.once("error", readyNo);
  tcp.once("error", readyNo);
  // Windows cannot bind a filesystem socket; ask() falls back to the TCP port.
  if (process.platform === "win32") done();
  else unix.listen(sockPath, () => { try { fs.chmodSync(sockPath, 0o600); } catch (_) {} done(); });
  tcp.listen(0, "127.0.0.1", () => {
    const addr = tcp.address();
    fs.writeFileSync(portPath, String(addr.port) + "\n", { mode: 0o600 });
    try { fs.chmodSync(portPath, 0o600); } catch (_) {}
    done();
  });
  current = {
    tokenPath, sockPath, portPath, ready, unix, tcp,
    setHandler(fn) { handler = fn; },
    stop() {
      try { unix.close(); } catch (_) {}
      try { tcp.close(); } catch (_) {}
      try { fs.unlinkSync(sockPath); } catch (_) {}
      if (current === this) current = null;
    },
  };
  return current;
}

function sendTo(payload, where) {
  return new Promise((resolve, reject) => {
    const socket = where.path ? net.connect({ path: where.path }) : net.connect({ host: "127.0.0.1", port: where.port });
    let buf = "";
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("timeout")); }, 8000);
    socket.on("data", (c) => { buf += c; });
    socket.on("error", (e) => { clearTimeout(timer); reject(e); });
    socket.on("end", () => {
      clearTimeout(timer);
      try { resolve(JSON.parse(buf)); }
      catch (_) { reject(new Error("bad reply")); }
    });
    socket.write(payload);
  });
}

function ask(dataDir, body, tokenOverride) {
  const token = tokenOverride != null ? String(tokenOverride) : fs.readFileSync(path.join(dataDir, "remote.token"), "utf8").trim();
  const payload = JSON.stringify(Object.assign({}, body, { token })) + "\n";
  const sock = path.join(dataDir, "remote.sock");
  if (fs.existsSync(sock)) return sendTo(payload, { path: sock });
  const port = Number(fs.readFileSync(path.join(dataDir, "remote.port"), "utf8"));
  if (!port) return Promise.reject(new Error("host control channel is not up"));
  return sendTo(payload, { port });
}

function printResult(res) {
  if (!res || !res.ok) {
    process.stderr.write(String((res && res.error) || "failed") + "\n");
    process.exitCode = 1;
    return;
  }
  if (res.op === "list") {
    const rows = res.grants || [];
    if (!rows.length) { process.stdout.write("no remote grants\n"); return; }
    for (const g of rows) {
      const can = Array.isArray(g.can) ? g.can.slice().sort().join(",") : "";
      const exp = g.exp ? new Date(g.exp).toISOString() : "none";
      process.stdout.write([g.tid || "", g.pub || "", can, exp, g.ok ? "ok" : "no"].join(" ") + "\n");
    }
    return;
  }
  if (res.op === "grant") {
    const can = Array.isArray(res.can) ? res.can.slice().sort().join(",") : "";
    process.stdout.write("granted " + (res.tid || "") + " " + can + "\n");
    return;
  }
  if (res.op === "revoke") process.stdout.write("revoked\n");
}

function flags(argv) {
  let control = false;
  let ttl = "";
  let who = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--control") control = true;
    else if (a === "--ttl") ttl = argv[++i] || "";
    else if (!who) who = a;
  }
  return { control, ttl, who };
}

async function cli(argv) {
  const dataDir = process.env.EUS_DATA;
  if (!dataDir) { process.stderr.write("EUS_DATA is not set\n"); process.exitCode = 1; return; }
  const args = argv.slice(2);
  const op = args[0];
  if (!op || op === "-h" || op === "--help") {
    process.stdout.write("eus-remote grant <tid>/<pub> [--control] [--ttl 1h]\neus-remote list\neus-remote revoke <tid>/<pub>\n");
    return;
  }
  const f = flags(args.slice(1));
  let body;
  if (op === "grant") body = { op, who: f.who, control: f.control, ttl: f.ttl };
  else if (op === "list") body = { op };
  else if (op === "revoke") body = { op, who: f.who };
  else { process.stderr.write("unknown command\n"); process.exitCode = 1; return; }
  try { printResult(await ask(dataDir, body)); }
  catch (e) {
    process.stderr.write(String((e && e.message) || e) + "\n");
    process.exitCode = 1;
  }
}

if (require.main === module) cli(process.argv);

module.exports = { serve, ask, cli, current: () => current };
