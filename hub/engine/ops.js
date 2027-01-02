// hub/ops.js — OS console over kernel.catalog() (single truth). Bridge = LLM pipe.
// Contract: apps publish via kernel.svc(ns, api, docs). Ops never invents cmds/sigs —
// needsTarget / pathish / pubish read only catalog.sig tokens (<path>, <pub…>, …).
LT.registerApp("engine/ops", function (kernel, container, LT, target) {
const { U } = LT;
const $ = (id) => container.querySelector("#" + id);
const tr = (en, hant, hans) => (LT.Lang && LT.Lang.t ? LT.Lang.t(en, hant, hans) : en);
const DEFAULT_BRIDGE = "ws://127.0.0.1:3794/ws";
const REC_MAX = 10;
const LOG_MAX = 80;

function bridgeUrl() {
  return (kernel.config && kernel.config.opsBridgeUrl) || DEFAULT_BRIDGE;
}

function hostOs() {
  const ua = navigator.userAgent || "";
  const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
  const s = (plat + " " + ua).toLowerCase();
  if (/windows|win32|win64/.test(s)) return "win";
  if (/android/.test(s)) return "android";
  if (/iphone|ipad|ipod|ios/.test(s)) return "ios";
  if (/mac|darwin/.test(s)) return "mac";
  if (/linux|cros/.test(s)) return "linux";
  return "js";
}
let saveQ = Promise.resolve();
function saveFile(name, text) {
  saveQ = saveQ.then(() => new Promise((done) => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    container.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { URL.revokeObjectURL(url); done(); }, 400);
  }));
  return saveQ;
}
// Zero-dep Node bridge: LLM/CLI → HTTP :3794 → WS → this Ops tab.
function bridgeScript() {
  return `#!/usr/bin/env node
// eus-ops-bridge — local pipe: agents HTTP → this process → Ops WebSocket
"use strict";
const http = require("http");
const crypto = require("crypto");
const PORT = Number(process.env.OPS_BRIDGE_PORT || 3794);
const HOST = process.env.OPS_BRIDGE_HOST || "127.0.0.1";
const agents = new Map();
const pending = new Map();
let seq = 0;
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function j(res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  });
  res.end(b);
}
function listAgents() {
  const now = Date.now();
  return [...agents.entries()].map(([id, a]) => ({
    id, online: a.ws.open, ageMs: now - (a.last || 0), meta: a.meta || {},
  }));
}
function send(ws, obj) {
  const data = Buffer.from(JSON.stringify(obj));
  const len = data.length;
  let hdr;
  if (len < 126) { hdr = Buffer.alloc(2); hdr[0] = 0x81; hdr[1] = len; }
  else if (len < 65536) { hdr = Buffer.alloc(4); hdr[0] = 0x81; hdr[1] = 126; hdr.writeUInt16BE(len, 2); }
  else { hdr = Buffer.alloc(10); hdr[0] = 0x81; hdr[1] = 127; hdr.writeUInt32BE(0, 2); hdr.writeUInt32BE(len, 6); }
  ws.sock.write(Buffer.concat([hdr, data]));
}
function identityFileRpc(method, params) {
  const m = String(method || "").trim();
  if (m === "identity.export" || m === "identity.import") return true;
  if (m === "call" || m === "ops.call") {
    const ref = Array.isArray(params) ? params[0] : (params && (params.ref || params.method));
    const r = String(ref || "").trim();
    return r === "identity.export" || r === "identity.import";
  }
  return false;
}
function callAgent(agentId, method, params, timeoutMs = 20000) {
  const a = agents.get(agentId);
  if (!a || !a.ws.open) return Promise.reject(new Error("agent offline: " + agentId));
  const id = "r" + (++seq);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending.delete(id); reject(new Error("timeout " + method)); }, timeoutMs);
    pending.set(id, { resolve, reject, t });
    send(a.ws, { type: "rpc", id, method, params: params || {} });
  });
}
function onWsMessage(ws, raw) {
  let m; try { m = JSON.parse(String(raw)); } catch { return; }
  if (m.type === "hello") {
    ws.id = String(m.id || ("a" + Date.now()));
    agents.set(ws.id, { ws, meta: m.meta || {}, last: Date.now() });
    send(ws, { type: "hello_ok", id: ws.id });
    console.log("[ops-bridge] agent", ws.id);
    return;
  }
  if (m.type === "pong" || m.type === "ping") {
    const a = ws.id && agents.get(ws.id);
    if (a) a.last = Date.now();
    if (m.type === "ping") send(ws, { type: "pong" });
    return;
  }
  if (m.type === "rpc_result" && m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.t);
    if (m.error) p.reject(new Error(m.error)); else p.resolve(m.result);
    return;
  }
  if (m.type === "meta" && ws.id) {
    const a = agents.get(ws.id);
    if (a) { a.meta = Object.assign({}, a.meta, m.meta || {}); a.last = Date.now(); }
  }
}
function attachWs(sock, head) {
  let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  const ws = { sock, open: true, id: null };
  sock.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const finOp = buf[0], opcode = finOp & 0x0f, masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const maskOff = off; const dataOff = off + (masked ? 4 : 0);
      if (buf.length < dataOff + len) return;
      let payload = buf.subarray(dataOff, dataOff + len);
      if (masked) {
        const mask = buf.subarray(maskOff, maskOff + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      buf = buf.subarray(dataOff + len);
      if (opcode === 0x8) { try { sock.end(); } catch {} return; }
      if (opcode === 0x9) { /* ping */ const pong = Buffer.alloc(2); pong[0] = 0x8a; pong[1] = 0; sock.write(pong); continue; }
      if (opcode === 0x1 || opcode === 0x0) onWsMessage(ws, payload);
    }
  });
  sock.on("close", () => { ws.open = false; if (ws.id) agents.delete(ws.id); });
  sock.on("error", () => { ws.open = false; if (ws.id) agents.delete(ws.id); });
}
const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return j(res, 204, {});
  const u = new URL(req.url || "/", "http://127.0.0.1");
  if (req.method === "GET" && u.pathname === "/health") return j(res, 200, { ok: true, agents: listAgents(), port: PORT });
  if (req.method === "GET" && u.pathname === "/agents") return j(res, 200, { agents: listAgents() });
  if (req.method === "POST" && u.pathname === "/rpc") {
    let body = "";
    for await (const c of req) body += c;
    let msg; try { msg = JSON.parse(body || "{}"); } catch { return j(res, 400, { error: "bad json" }); }
    if (identityFileRpc(msg.method, msg.params)) return j(res, 403, { ok: false, error: "not available" });
    const agentId = msg.agent || msg.agentId || (listAgents()[0] && listAgents()[0].id);
    if (!agentId) return j(res, 503, { error: "no agents — open Ops in EUS and tap Save & join" });
    try {
      const result = await callAgent(agentId, msg.method, msg.params, msg.timeoutMs || 20000);
      return j(res, 200, { ok: true, agent: agentId, result });
    } catch (e) { return j(res, 504, { ok: false, error: String(e.message || e) }); }
  }
  if (req.method === "GET" && u.pathname === "/") {
    return j(res, 200, {
      ok: true, name: "eus-ops-bridge",
      use: "POST /rpc {method,params} · GET /health · Ops joins ws://HOST:PORT/ws",
      port: PORT, agents: listAgents().length,
    });
  }
  j(res, 404, { error: "use GET /health|/agents or POST /rpc" });
});
server.on("upgrade", (req, sock, head) => {
  if ((req.url || "").split("?")[0] !== "/ws") { sock.destroy(); return; }
  const key = req.headers["sec-websocket-key"];
  if (!key) { sock.destroy(); return; }
  const accept = crypto.createHash("sha1").update(key + GUID).digest("base64");
  sock.write(
    "HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " +
    accept + "\\r\\n\\r\\n"
  );
  attachWs(sock, head);
});
server.listen(PORT, HOST, () => {
  console.log("[ops-bridge] http://" + HOST + ":" + PORT + "  ws://" + HOST + ":" + PORT + "/ws");
  console.log("[ops-bridge] keep this running; in EUS Ops → Bridge → Save & join");
  console.log("[ops-bridge] agents: POST http://" + HOST + ":" + PORT + "/rpc  {\\"method\\":\\"help\\"}");
});
`;
}
function mcpScript() {
  return `#!/usr/bin/env node
// eus-ops-mcp — Cursor/Claude MCP stdio → local ops-bridge :3794
"use strict";
const http = require("http");
const BRIDGE = process.env.OPS_BRIDGE || "http://127.0.0.1:3794";

function rpc(method, params) {
  const body = JSON.stringify({ method, params: params || {} });
  const u = new URL("/rpc", BRIDGE);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: u.hostname, port: u.port || 80, path: u.pathname,
      method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, (res) => {
      let d = ""; res.on("data", (c) => d += c);
      res.on("end", () => {
        let j; try { j = JSON.parse(d || "{}"); } catch { return reject(new Error("bad json from bridge")); }
        if (res.statusCode >= 400 || j.ok === false) reject(new Error(j.error || res.statusMessage));
        else resolve(j.result);
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}
function write(msg) {
  const b = Buffer.from(JSON.stringify(msg));
  process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n");
  process.stdout.write(b);
}
async function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => { if (id !== undefined) write({ jsonrpc: "2.0", id, result }); };
  const fail = (code, message) => { if (id !== undefined) write({ jsonrpc: "2.0", id, error: { code, message } }); };
  try {
    if (method === "initialize") {
      return reply({
        protocolVersion: params && params.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "eus-ops", version: "1" },
      });
    }
    if (method === "notifications/initialized" || method === "initialized") return;
    if (method === "tools/list") {
      return reply({
        tools: [{
          name: "eus_ops",
          description: "Call an EUS Ops / OS service method on the open entity (bridge must be up, Ops Bridge joined). Try method \\"help\\" first.",
          inputSchema: {
            type: "object",
            properties: {
              method: { type: "string", description: "e.g. help, whoami, svc, net.snapshot, ops.status" },
              params: { description: "object or positional array" },
            },
            required: ["method"],
          },
        }],
      });
    }
    if (method === "tools/call") {
      const name = params && params.name;
      const args = (params && params.arguments) || {};
      if (name !== "eus_ops") return fail(-32601, "unknown tool");
      const result = await rpc(String(args.method || "help"), args.params);
      return reply({ content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
    }
    if (method === "ping") return reply({});
    return fail(-32601, "method not found: " + method);
  } catch (e) { fail(-32000, String(e.message || e)); }
}
let buf = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    const s = buf.toString("utf8");
    const m = s.match(/^Content-Length:\\s*(\\d+)\\r?\\n\\r?\\n/i);
    if (!m) break;
    const len = Number(m[1]);
    const start = m[0].length;
    const bytes = Buffer.byteLength(s.slice(0, start), "utf8");
    if (buf.length < bytes + len) break;
    const raw = buf.subarray(bytes, bytes + len).toString("utf8");
    buf = buf.subarray(bytes + len);
    let msg; try { msg = JSON.parse(raw); } catch { continue; }
    handle(msg);
  }
});
process.stdin.on("end", () => process.exit(0));
`;
}
function winLauncher() {
  return `@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install from https://nodejs.org then run this again.
  pause
  exit /b 1
)
echo Starting EUS Ops bridge on http://127.0.0.1:3794 ...
echo Keep this window open. In EUS: Ops → Bridge → Save ^& join
node "eus-ops-bridge.js"
echo.
pause
`;
}
function unixLauncher(kind) {
  const mac = kind === "mac";
  return `#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js not found. Install from https://nodejs.org then run again."
  ${mac ? "read -r -p 'Press Enter… '" : ""}
  exit 1
fi
echo "Starting EUS Ops bridge on http://127.0.0.1:3794 …"
echo "Keep this terminal open. In EUS: Ops → Bridge → Save & join"
exec node "eus-ops-bridge.js"
`;
}
function bridgeHow(os) {
  const run =
    os === "win" ? "double-click eus-ops-bridge.cmd (needs Node.js)"
    : os === "mac" ? "double-click eus-ops-bridge.command (needs Node.js; allow in Privacy if asked)"
    : os === "linux" ? "chmod +x eus-ops-bridge.sh && ./eus-ops-bridge.sh"
    : "node eus-ops-bridge.js";
  return `<b>How agents reach this entity</b><br>
1. Download &amp; run the local bridge on this computer — ${run}. Leave that window open.<br>
2. URL below is Ops→bridge WebSocket (default is fine). Tap <b>Save &amp; join</b> until HUD shows <b>BRG on</b>.<br>
3. LLM/CLI: <b>POST http://127.0.0.1:3794/rpc</b> with {"method":"help"}. Cursor: download <b>MCP</b>, point mcp.json at that file (bridge must be running).`;
}
async function downloadBridgePack() {
  const os = hostOs();
  await saveFile("eus-ops-bridge.js", bridgeScript());
  if (os === "win") await saveFile("eus-ops-bridge.cmd", winLauncher());
  else if (os === "mac") await saveFile("eus-ops-bridge.command", unixLauncher("mac"));
  else if (os === "linux") await saveFile("eus-ops-bridge.sh", unixLauncher("linux"));
}

let cat = { areas: [], cmds: [] };
let catT = null;
function omitIdentityFile(c) {
  if (!c) return c;
  const cmds = (c.cmds || []).filter((cmd) => !(LT.identityFileOp && LT.identityFileOp(cmd.key)));
  const areas = (c.areas || []).filter((a) => a.id !== "identity" || cmds.some((cmd) => cmd.ns === "identity"));
  return { areas, cmds };
}
async function refreshCatalog() {
  const c = await kernel.catalog().catch(() => null);
  if (c) cat = omitIdentityFile(c);
  renderHits();
}
function catalog() {
  return cat;
}
function areas() {
  return catalog().areas.map((a) => ({ id: a.id, hint: a.hint || "" }));
}
function cmdRow(key) {
  const s = String(key || "");
  const cat = catalog();
  let row = cat.cmds.find((c) => c.key === s);
  if (row) return row;
  if (!s.includes(".")) {
    row = cat.cmds.find((c) => c.ns === "ops" && c.method === s);
    if (row) return row;
  }
  return null;
}

container.innerHTML = `
  <style>
    .op{display:flex;flex-direction:column;height:100%;min-height:0;background:#0e1114;color:#d7dde3;font:13px var(--lt-mono);box-sizing:border-box;--nt-h:72px;--hits-h:36%}
    .op-hud{flex:none;display:flex;gap:8px;align-items:center;padding:8px 10px;border-bottom:1px solid #2a3138;background:#161a1e;font-size:12px}
    .op-hud b{color:#9ecbff}
    .op-hud .ok{color:#6ee7a0} .op-hud .bad{color:#ff8a80} .op-hud .dim{color:#7a848e}
    .op-hud button{min-height:36px;padding:0 12px;background:#1c232a;color:#9ecbff;border:1px solid #2a3138;border-radius:8px;cursor:pointer;font:12px var(--lt-mono)}
    .op-nt{flex:none;height:var(--nt-h);max-height:40%;overflow:auto;border-bottom:0;background:#12161a}
    .op-nt.off{height:0;overflow:hidden;border:0}
    .op-nt div{display:flex;gap:8px;padding:8px 10px;min-height:40px;cursor:pointer;align-items:center}
    .op-nt div:active{background:#1c232a}
    .op-nt .t{color:#ffcc66;flex:none} .op-nt .b{color:#c5cdd4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .op-nt .empty{color:#5c6570;padding:8px 10px}
    .op-split{flex:none;height:14px;cursor:row-resize;touch-action:none;background:#161a1e;position:relative;border-top:1px solid #2a3138;border-bottom:1px solid #2a3138}
    .op-split:active,.op-split:hover{background:#1c232a}
    .op-split::after{content:"";position:absolute;left:28%;right:28%;top:5px;height:4px;border-radius:4px;background:#4a5560}
    .op-split.off{display:none}
    .op-log{flex:1 1 auto;min-height:48px;overflow:auto;padding:4px 0;-webkit-overflow-scrolling:touch}
    .op-row{display:grid;grid-template-columns:52px 6.5em 1fr;gap:8px;padding:8px 10px;cursor:pointer;border-left:2px solid transparent;min-height:40px;align-items:center}
    .op-row:active{background:#1c232a}
    .op-row.fail{border-left-color:#ff8a80;background:#1a1212}
    .op-row.ok{border-left-color:#2e7d4f}
    .op-row .ts{color:#5c6570} .op-row .cmd{color:#9ecbff} .op-row .scan{color:#d7dde3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .op-row pre{grid-column:1/-1;margin:0 0 6px 0;color:#9aa3ab;white-space:pre-wrap;word-break:break-word;max-height:none;overflow:auto;display:none}
    .op-row.open pre{display:block}
    .op-assist{flex:none;height:var(--hits-h);min-height:88px;max-height:72%;display:flex;flex-direction:column;min-width:0;background:#161a1e}
    .op-crumb{flex:none;padding:6px 12px;font-size:12px;color:#9ecbff;border-bottom:1px solid #2a3138}
    .op-hits{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch}
    .op-hits button{display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px;min-height:44px;padding:0 12px;background:transparent;color:#e8eef4;border:0;border-bottom:1px solid #2a3138;cursor:pointer;font:13px var(--lt-mono);text-align:left}
    .op-hits button.sel,.op-hits button:active{background:#1a73e8;color:#fff}
    .op-hits button i{color:#7a848e;font-style:normal;font-size:12px}
    .op-hits button.sel i{color:#cfe3ff}
    .op-fill{flex:none;display:flex;flex-wrap:wrap;gap:8px;padding:8px 10px;background:#12161a;border-bottom:1px solid #2a3138}
    .op-fill:empty{display:none}
    .op-fill button{min-height:40px;padding:0 12px;border-radius:8px;border:1px solid #2a3138;background:#1c232a;color:#d7dde3;cursor:pointer;font:12px var(--lt-mono)}
    .op-bar{flex:none;display:flex;gap:8px;padding:8px;border-top:1px solid #2a3138;background:#161a1e;align-items:stretch}
    .op-bar input{flex:1;min-width:0;background:#0e1114;color:#e8eef4;border:1px solid #2a3138;border-radius:8px;padding:12px;font:16px var(--lt-mono);outline:none}
    .op-bar button{min-width:64px;min-height:44px;border:0;border-radius:8px;cursor:pointer;font:13px var(--lt-font);font-weight:700}
    .op-back{background:#2a3138;color:#e8eef4}
    .op-go{background:#1a73e8;color:#fff}
    .op-go:disabled{opacity:.35;cursor:default}
    .op-br{display:none;flex-direction:column;gap:8px;padding:10px;background:#161a1e;border-bottom:1px solid #2a3138;flex:none}
    .op-br.on{display:flex}
    .op-br input{width:100%;box-sizing:border-box;background:#0e1114;color:#d7dde3;border:1px solid #2a3138;border-radius:8px;padding:12px;font:16px var(--lt-mono)}
    .op-br .row{display:flex;gap:8px;flex-wrap:wrap}
    .op-br .row button{flex:1;min-height:44px;min-width:7em;border:0;border-radius:8px;background:#1c232a;color:#e8eef4;cursor:pointer;font-weight:700}
    .op-br .row button.pri{background:#1a73e8;color:#fff}
    .op-br .how{margin:0;color:#9aa3ab;font:12px var(--lt-mono);line-height:1.45}
    .op-br .how b{color:#cfe3ff;font-weight:700}
    .op-br label{display:block;color:#7a848e;font:11px var(--lt-mono)}
  </style>
  <div class="op" id="o-root">
    <div class="op-hud">
      <b>${tr("Terminal", "終端機", "终端")}</b>
      <span id="o-port" class="dim">PORT —</span>
      <span id="o-st" class="dim">BRG off</span>
      <span id="o-nu" class="dim">N0</span>
      <span class="dim" id="o-hint"></span>
      <span style="flex:1"></span>
      <button type="button" id="o-br">${tr("Bridge", "橋接", "桥接")}</button>
    </div>
    <div class="op-br" id="o-bridge">
      <p class="how" id="o-br-how"></p>
      <div class="row">
        <button type="button" class="pri" id="o-dl">${tr("Download", "下載", "下载")}</button>
        <button type="button" id="o-dl-js">${tr(".js only", "僅 .js", "仅 .js")}</button>
        <button type="button" id="o-dl-mcp">MCP</button>
      </div>
      <label for="o-url">${tr("Ops joins this WebSocket (bridge must already be running)", "終端機加入此 WebSocket（橋接須已在執行）", "终端加入此 WebSocket（桥接须已在运行）")}</label>
      <input id="o-url" inputmode="url" autocapitalize="none" autocomplete="off">
      <div class="row">
        <button type="button" class="pri" id="o-save">${tr("Save & join", "儲存並加入", "保存并加入")}</button>
        <button type="button" id="o-re">${tr("Retry", "重試", "重试")}</button>
        <button type="button" id="o-bx">${tr("Close", "關閉", "关闭")}</button>
      </div>
    </div>
    <div class="op-nt" id="o-nt"></div>
    <div class="op-split" id="o-sp-nt"></div>
    <div class="op-log" id="o-log"></div>
    <div class="op-split" id="o-sp-hits"></div>
    <div class="op-assist">
      <div class="op-crumb" id="o-crumb">area</div>
      <div class="op-fill" id="o-fill"></div>
      <div class="op-hits" id="o-hits"></div>
    </div>
    <div class="op-bar">
      <button type="button" class="op-back" id="o-back">Back</button>
      <input id="o-in" spellcheck="false" autocomplete="off" autocapitalize="none" autocorrect="off" inputmode="text" placeholder="area › cmd › target · Go">
      <button type="button" class="op-go" id="o-go">Go</button>
  </div>
  </div>`;

const inn = $("o-in");
const logEl = $("o-log");
const hitsEl = $("o-hits");
const fillEl = $("o-fill");
const ntEl = $("o-nt");
const hintEl = $("o-hint");
const rootEl = $("o-root");
const crumbEl = $("o-crumb");
let lay = { nt: 72, hits: 0.36 };
const saveLay = () => { kernel.local.set(["layout"], lay).catch(() => {}); };
kernel.local.get(["layout"]).then((v) => {
  if (v && typeof v === "object") lay = Object.assign(lay, v);
  if (!(lay.nt >= 0)) lay.nt = 72;
  if (!(lay.hits > 0)) lay.hits = 0.36;
  applyLay();
}).catch(() => {});
function applyLay() {
  if (!rootEl) return;
  const ntOff = ntEl && ntEl.classList.contains("off");
  rootEl.style.setProperty("--nt-h", (ntOff ? 0 : lay.nt) + "px");
  rootEl.style.setProperty("--hits-h", Math.round(lay.hits * 1000) / 10 + "%");
  const spNt = $("o-sp-nt");
  if (spNt) spNt.classList.toggle("off", !!ntOff);
}
function bindSplit(el, which) {
  if (!el) return;
  el.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    const box = rootEl.getBoundingClientRect();
    const y0 = e.clientY;
    const nt0 = lay.nt;
    const h0 = lay.hits;
    const move = (ev) => {
      const dy = ev.clientY - y0;
      if (which === "nt") lay.nt = Math.max(36, Math.min(box.height * 0.4, nt0 + dy));
      else lay.hits = Math.max(0.16, Math.min(0.68, h0 - dy / box.height));
      applyLay();
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      saveLay();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  });
  el.addEventListener("dblclick", () => {
    if (which === "nt") lay.nt = 72;
    else lay.hits = 0.36;
    applyLay();
    saveLay();
  });
}
bindSplit($("o-sp-nt"), "nt");
bindSplit($("o-sp-hits"), "hits");
applyLay();
let hitSel = 0;
let hits = [];
let area = "";
let hitGen = 0;
let recents = [];
kernel.local.get(["recents"]).then((v) => {
  if (Array.isArray(v)) { recents = v.slice(0, REC_MAX); renderHits(); }
}).catch(() => {});

function areaItems(id) {
  const ns = String(id || "");
  return catalog().cmds.filter((c) => c.ns === ns).map((c) => ({
    kind: "cmd",
    key: c.ns === "ops" ? c.method : c.key,
    label: c.method,
    hint: cmdHint(c.key),
    area: ns,
  }));
}
function allCmdItems() {
  return catalog().cmds.map((c) => ({
    kind: "cmd",
    key: c.ns === "ops" ? c.method : c.key,
    label: c.ns === "ops" ? c.method : c.key,
    hint: cmdHint(c.key),
    area: c.ns,
  }));
}
function names() {
  const out = [];
  for (const c of catalog().cmds) {
    out.push(c.key);
    if (c.ns === "ops") out.push(c.method);
  }
  return [...new Set(out)];
}
function sigOf(n) {
  const row = cmdRow(n);
  return row && row.sig != null ? row.sig : null;
}
/** True iff catalog.sig has a required token (`<…>`). Empty/missing sig ⇒ bare Go. */
function needsTarget(n) {
  const sig = sigOf(n);
  return !!(sig && sig.includes("<"));
}
function pathish(n) {
  return (sigOf(n) || "").includes("<path>");
}
function pubish(n) {
  return /<pub/.test(sigOf(n) || "");
}
function cmdHint(n) {
  const row = cmdRow(n);
  if (!row) return "run";
  if (!row.hasDocs) return "no docs";
  if (row.hint) return row.sig && row.sig.includes("<") ? row.sig + " · " + row.hint : row.hint;
  if (row.sig && row.sig.includes("<")) return row.sig;
  return "run";
}
function pubsOf(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x.map((p) => typeof p === "string" ? p : (p && (p.pub || p.pubHex)) || "").filter(Boolean);
  return [];
}
async function pubChoices(n) {
  const allow = /allow/i.test(n);
  const denyOnly = /deny/i.test(n) && !allow;
  const denied = pubsOf(await kernel.call("net.denied").catch(() => []));
  const tagged = pubsOf(await kernel.call("people.tagged").catch(() => []));
  const presence = pubsOf(await kernel.call("net.presence").catch(() => []));
  const dir = await kernel.call("people.directory").catch(() => ({ people: [] }));
  const byPub = new Map(((dir && dir.people) || []).map((p) => [p.pub, p]));
  const was = await kernel.call("able.usual", { op: n.includes(".") ? n : "ops." + n }).catch(() => null), before = was ? Object.values(was).flat().filter((v) => byPub.has(v)) : [];
  const rows = [];
  const add = (p, hint) => {
    if (!p || rows.some((r) => r.val === p)) return;
    const info = byPub.get(p);
    const lab = info && info.tid ? info.tid : p.slice(0, 16) + (p.length > 16 ? "…" : "");
    rows.push({ kind: "pub", key: p, label: lab, hint: info && info.tid ? hint + " · " + p.slice(0, 8) : hint, val: p });
  };
  if (allow) denied.forEach((p) => add(p, "denied"));
  else if (denyOnly) {
    tagged.forEach((p) => add(p, "tagged"));
    presence.forEach((p) => add(p, "live"));
  } else {
    before.forEach((p) => add(p, "before"));
    tagged.forEach((p) => add(p, "tagged"));
    presence.forEach((p) => add(p, "live"));
    denied.forEach((p) => add(p, "denied"));
  }
  if (!rows.length) {
    rows.push({
      kind: "dead", key: "", label: "no peers",
      hint: allow ? "deny list empty" : "tag a peer or wait presence", dead: true,
    });
  }
  return rows;
}
function callNeedPathOf(parsed) {
  if (!parsed || parsed.name !== "call") return false;
  const rest = String(parsed.rest || "");
  const ref = rest.split(/\s+/)[0] || "";
  const more = ref ? rest.slice(ref.length).trim() : "";
  return !!(ref && ref.includes(".") && needsTarget(ref) && pathish(ref) && !more.includes("/") && !more.startsWith("{"));
}
function callNeedPubOf(parsed) {
  if (!parsed || parsed.name !== "call") return false;
  const rest = String(parsed.rest || "");
  const ref = rest.split(/\s+/)[0] || "";
  const more = ref ? rest.slice(ref.length).trim() : "";
  return !!(ref && needsTarget(ref) && pubish(ref) && !more);
}
function readyToSend(parsed, raw) {
  if (!parsed || parsed.jsonErr) return false;
  const rest = String(parsed.rest || "");
  if (!needsTarget(parsed.name)) return true;
  if (!rest) return false;
  if (parsed.name === "call") {
    const ref = rest.split(/\s+/)[0];
    const more = rest.slice(ref.length).trim();
    if (!ref) return false;
    if (needsTarget(ref) && !more) return false;
    return true;
  }
  const sig = sigOf(parsed.name) || "";
  if (sig.includes("<path>") && !rest.includes("/") && !String(rest).startsWith("{")) return false;
  if (sig.includes("<text>") && rest.split(/\s+/).length < 2 && !String(rest).startsWith("{")) return false;
  if (sig.includes("<on>") && !rest) return false;
  if (sig.includes("<json>") && !rest) return false;
  if (sig.includes("<ref>") && !rest) return false;
  if (sig.includes("<hash>") && !rest) return false;
  if (sig.includes("<pub") && !rest) return false;
  return true;
}
function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
function parseLine(line) {
  const t = String(line || "").trim();
  if (!t) return null;
  const sp = t.indexOf(" ");
  const name = sp < 0 ? t : t.slice(0, sp);
  const rest = sp < 0 ? "" : t.slice(sp + 1).trim();
  if (!rest) return { name, params: null, rest: "" };
  if (rest.startsWith("{") || rest.startsWith("[")) {
    try { return { name, params: JSON.parse(rest), rest }; }
    catch (e) { return { name, params: rest, rest, jsonErr: e.message }; }
  }
  const parts = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(rest))) parts.push(m[1] != null ? m[1] : m[2]);
  return { name, params: parts, rest };
}
function score(n, q) {
  const a = n.toLowerCase(), b = String(q || "").toLowerCase();
  if (!b) {
    const i = recents.indexOf(n);
    return i >= 0 ? 1000 - i : 1;
  }
  if (a === b) return 900;
  if (a.startsWith(b)) return 800 - (a.length - b.length);
  if (a.includes(b)) return 500;
  let j = 0;
  for (let i = 0; i < a.length && j < b.length; i++) if (a[i] === b[j]) j++;
  return j === b.length ? 200 - a.length : -1;
}
function rank(q, pool) {
  const src = pool || names();
  return src.map((n) => ({ n, s: score(n, q) })).filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.n.localeCompare(b.n)).map((x) => x.n);
}
function scan(name, raw, err) {
  if (err) return String(err);
  if (raw == null) return "ok";
  if (typeof raw !== "object") return String(raw);
  if (raw.ok === false) {
    const bits = Object.keys(raw).filter((k) => k !== "ok").slice(0, 4)
      .map((k) => k + "=" + (typeof raw[k] === "object" ? "…" : raw[k]));
    return bits.join("  ") || "fail";
  }
  if (Array.isArray(raw)) {
    if (!raw.length) return "[]";
    if (typeof raw[0] === "string") return raw.slice(0, 6).join("  ") + (raw.length > 6 ? " +" + (raw.length - 6) : "");
    return "n=" + raw.length;
  }
  const out = [];
  for (const [k, v] of Object.entries(raw)) {
    if (v == null || typeof v === "object") {
      if (Array.isArray(v)) out.push(k + "=" + v.length);
      else if (k === "who" && v.traceid) out.push(v.traceid);
      continue;
    }
    const s = String(v);
    out.push(k + "=" + (s.length > 40 ? s.slice(0, 36) + "…" : s));
    if (out.length >= 6) break;
  }
  return out.join("  ") || "ok";
}
function pushLog(line, name, raw, err, ms) {
  const row = document.createElement("div");
  const ok = !err && !(raw && raw.ok === false);
  row.className = "op-row " + (ok ? "ok" : "fail");
  const ts = new Date();
  const hh = String(ts.getHours()).padStart(2, "0") + ":" + String(ts.getMinutes()).padStart(2, "0") + ":" + String(ts.getSeconds()).padStart(2, "0");
  let json = "";
  try { json = err ? String(err) : JSON.stringify(raw, null, 2); } catch { json = String(raw); }
  const shown = String(line || name || "");
  row.innerHTML = `<span class="ts">${hh}</span><span class="cmd">${esc(name)}</span><span class="scan">${esc(scan(name, raw, err))}${ms != null ? "  " + ms + "ms" : ""}</span><pre>${esc(json)}</pre>`;
  row.querySelector(".cmd").onclick = (e) => {
    e.stopPropagation();
    inn.value = shown;
    renderHits();
  };
  row.onclick = () => row.classList.toggle("open");
  logEl.insertBefore(row, logEl.firstChild);
  while (logEl.children.length > LOG_MAX) logEl.removeChild(logEl.lastChild);
}
function saveRec(name) {
  recents = [name].concat(recents.filter((x) => x !== name)).slice(0, REC_MAX);
  kernel.local.set(["recents"], recents).catch(() => {});
}
let lastPaths = [];
/** Paths for a command that wants one: what it was given before, then what is around there. */
async function pathChoices(op) {
  const full = op ? (op.includes(".") ? op : "ops." + op) : "", was = full ? await kernel.call("able.usual", { op: full }).catch(() => null) : null, one = was && Object.values(was).flat().find((v) => (Array.isArray(v) && v.length > 1) || (typeof v === "string" && v.includes("/")));
  const l = await kernel.call("able.choices", { path: one || kernel.trust.profileHome(), t: "path", op: full, k: "0", limit: 10 }).catch(() => []);
  const own = [kernel.trust.profileHome(), kernel.trust.home(), ["hub"]].map((p) => ({ v: p, name: p[0] }));
  const seen = new Set(), out = [{ kind: "browse", key: "browse", label: "browse", hint: "filer pick" }];
  for (const c of [...l, ...own]) { const val = "/" + c.v.join("/"); if (seen.has(val)) continue; seen.add(val); out.push({ kind: "path", key: val, label: c.name || c.v[c.v.length - 1], hint: val, val }); }
  return (lastPaths = out);
}
/** An address and nothing else: what can be done there, likeliest first, written out as the command that does it. */
async function doable(path) {
  const r = await kernel.call("able.at", { path, limit: 20 }).catch(() => null);
  return ((r && r.acts) || []).map((a) => {
    const plain = { "db.set": (q) => (q.hash ? "db.endorse " + JSON.stringify([q.path, q.hash, q.meta || ""]) : "db.remove " + JSON.stringify([q.path])) }[a.op], line = "call " + (plain ? plain(a.params) : a.op + " " + JSON.stringify(a.params));
    return a.op === "db.put" ? null : { kind: "line", key: line, label: a.none ? tr("Remove", "移除", "移除") : a.label || a.op, hint: a.op + (a.why === "done" ? " · ✓" : a.why === "others" ? " · +" : ""), val: line };
  }).filter(Boolean);
}
function rankItems(q, items) {
  return items.map((it) => {
    const s = Math.max(score(it.label || "", q), score(it.key || "", q), score(it.hint || "", q));
    return { it, s };
  }).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s || String(a.it.label).localeCompare(b.it.label)).map((x) => x.it);
}
function paintHits(list, crumb, parsed, staged, raw) {
  hits = list;
  if (hitSel >= hits.length) hitSel = Math.max(0, hits.length - 1);
  hitsEl.innerHTML = "";
  hits.slice(0, 24).forEach((it, i) => {
    const b = document.createElement("button");
    b.type = "button";
    if (i === hitSel) b.className = "sel";
    if (it.dead) b.style.opacity = "0.55";
    b.innerHTML = `<span>${esc(it.label)}</span><i>${esc(it.hint || "")}</i>`;
    b.onclick = () => onHit(it);
    hitsEl.appendChild(b);
  });
  hintEl.textContent = crumb || "";
  if (crumbEl) crumbEl.textContent = crumb || "area › cmd › target";
  const go = $("o-go");
  if (go) go.disabled = !readyToSend(parsed, raw || inn.value);
  renderFill(parsed, staged);
}
function onHit(it) {
  if (!it || it.dead) return;
  if (it.kind === "area") { area = it.key; inn.value = ""; renderHits(); return; }
  if (it.kind === "call-area") { setLine("call " + it.key + " "); return; }
  if (it.kind === "browse") {
    kernel.call("shell.pick", { mode: "any" }).then((segs) => {
      if (!segs || !segs.length) return;
      applyTarget("/" + (Array.isArray(segs) ? segs.join("/") : segs), true);
    }).catch((e) => pushLog("browse", "browse", null, e.message || e));
    return;
  }
  if (it.kind === "line") { setLine(it.val); return; }
  if (it.kind === "path" || it.kind === "pub" || it.kind === "flag") { applyTarget(it.val, true); return; }
  if (it.kind === "call-cmd") { applyTarget(it.key, true); return; }
  if (it.kind === "cmd") {
    if (it.area) area = it.area;
    pick(it.key, !needsTarget(it.key));
  }
}
function setLine(v) {
  inn.value = v;
  renderHits();
}
function applyTarget(extra, replaceRest) {
  const parsed = parseLine(inn.value);
  const name = parsed ? parsed.name : "";
  const rest = parsed ? String(parsed.rest || "") : "";
  if (name === "call" && replaceRest && String(extra).startsWith("/")) {
    const ref = rest.split(/\s+/)[0] || "";
    setLine("call " + ref + " " + extra + " ");
    return;
  }
  if (name === "call" && replaceRest && extra.includes(".")) {
    setLine("call " + extra + (needsTarget(extra) ? " " : ""));
    return;
  }
  if (replaceRest) setLine(name + " " + extra + " ");
  else setLine((inn.value.replace(/\s+$/, "") + " " + extra).trim() + " ");
  if (name === "tagPeer" && extra && !String(extra).includes(" ") && /^[0-9a-f]{32,}$/i.test(extra)) {
    kernel.call("people.directory").then((d) => {
      const row = ((d && d.people) || []).find((p) => p.pub === extra);
      if (row && row.tid) setLine(name + " " + extra + " " + row.tid + " ");
    }).catch(() => {});
  }
}
function renderHits() {
  renderHitsAsync();
}
async function renderHitsAsync() {
  const gen = ++hitGen;
  const raw = inn.value;
  const parsed = parseLine(raw);
  const rest = parsed ? String(parsed.rest || "") : "";
  const staged = !!(parsed && (/\s$/.test(raw) || rest.length) && needsTarget(parsed.name));
  const q = !parsed ? String(raw || "").trim() : (!rest && !/\s$/.test(raw) ? parsed.name : "");
  let list = [];
  let crumb = "";
  if (/^\/\S+\s*$/.test(raw)) {
    list = await doable(raw.trim().split("/").filter(Boolean)); if (gen !== hitGen) return; crumb = raw.trim() + " ›";
  } else if (parsed && parsed.name === "call") {
    const tok = rest.split(/\s+/)[0] || "";
    const areaList = areas();
    const nsHit = areaList.find((a) => a.id === tok || (tok.endsWith(".") && a.id === tok.slice(0, -1)));
    const dotted = tok.includes(".");
    if (callNeedPathOf(parsed)) {
      list = await pathChoices(tok); if (gen !== hitGen) return; crumb = "call › " + tok + " › path";
    } else if (callNeedPubOf(parsed)) {
      list = await pubChoices(tok); if (gen !== hitGen) return; crumb = "call › " + tok + " › pub";
    } else if (!tok) {
      list = areaList.map((a) => ({ kind: "call-area", key: a.id, label: a.id, hint: a.hint || "svc" }));
      crumb = "call › area";
    } else if (!dotted && nsHit) {
      list = areaItems(nsHit.id).map((it) => ({
        kind: "call-cmd",
        key: it.key.includes(".") ? it.key : (it.area === "ops" ? it.key : nsHit.id + "." + it.label),
        label: it.label,
        hint: it.hint,
      }));
      crumb = "call › " + nsHit.id;
    } else if (!readyToSend(parsed, raw)) {
      list = []; crumb = "call › " + tok + " › " + (sigOf(tok) || "arg");
    }
  } else if (staged && parsed && pubish(parsed.name) && !rest) {
    list = await pubChoices(parsed.name); if (gen !== hitGen) return;
    crumb = (area || "ops") + " › " + parsed.name + " › pub";
  } else if (callNeedPathOf(parsed) || (staged && parsed && pathish(parsed.name) && parsed.name !== "call" && !rest.includes("/") && !String(rest).startsWith("{"))) {
    list = await pathChoices(parsed.name); if (gen !== hitGen) return; crumb = (area || "ops") + " › " + parsed.name + " › path";
  } else if (staged && parsed && parsed.name === "capsRelay" && !rest) {
    list = [
      { kind: "flag", key: "on", label: "on", hint: "offer relay", val: "true" },
      { kind: "flag", key: "off", label: "off", hint: "stop", val: "false" },
    ];
    crumb = "ops › capsRelay";
  } else if (staged && parsed && parsed.name === "bridge" && !rest) {
    list = ["status", "reconnect", "off"].map((x) => ({ kind: "flag", key: x, label: x, hint: "bridge", val: x }));
    crumb = "ops › bridge";
  } else if (parsed && needsTarget(parsed.name) && rest && !readyToSend(parsed, raw)) {
    list = []; crumb = parsed.name + " › " + (sigOf(parsed.name) || "arg") + " · Go";
  } else if (!parsed || (!rest && !/\s$/.test(raw))) {
    if (!area && !q) {
      const rec = recents.slice(0, 5).map((n) => ({ kind: "cmd", key: n, label: n, hint: cmdHint(n) }));
      list = rec.concat(areas().map((a) => ({ kind: "area", key: a.id, label: a.id, hint: a.hint || "svc" })));
      crumb = "area";
    } else if (area && !q) {
      list = areaItems(area); crumb = area;
    } else if (area && q) {
      list = rankItems(q, areaItems(area)); crumb = area;
    } else {
      const areaHits = rankItems(q, areas().map((a) => ({ kind: "area", key: a.id, label: a.id, hint: a.hint || "svc" })));
      const cmds = rankItems(q, allCmdItems());
      list = areaHits.concat(cmds).slice(0, 24); crumb = "search";
    }
  } else if (parsed && readyToSend(parsed, raw)) {
    list = []; crumb = "Go";
  }
  if (gen !== hitGen) return;
  paintHits(list, crumb, parsed, staged, raw);
}
function renderFill(parsed, staged) {
  fillEl.innerHTML = "";
  if (!parsed) return;
  const rest = String(parsed.rest || "");
  const add = (lab, extra) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = lab;
    b.onclick = () => applyTarget(extra, true);
    fillEl.appendChild(b);
  };
  if (staged && (pathish(parsed.name) || callNeedPathOf(parsed))) {
    const more = parsed.name === "call" ? rest.slice((rest.split(/\s+/)[0] || "").length) : rest;
    if (!String(more).includes("/")) lastPaths.filter((p) => p.val).slice(0, 4).forEach((p) => add(p.label, p.val));
  }
  if (parsed.name === "capsRelay" && !rest) { add("on", "true"); add("off", "false"); }
  if (parsed.name === "bridge" && !rest) { add("status", "status"); add("connect", "reconnect"); add("off", "off"); }
}
function pick(n, runIfBare) {
  if (runIfBare && !needsTarget(n)) {
    inn.value = n;
    runLine(n);
    return;
  }
  inn.value = n + (needsTarget(n) || sigOf(n) ? " " : "");
  renderHits();
}
function back() {
  if ($("o-bridge").classList.contains("on")) {
    $("o-bridge").classList.remove("on");
    return;
  }
  const v = inn.value;
  if (v) {
    if (/\s$/.test(v)) { inn.value = v.replace(/\s+$/, ""); renderHits(); return; }
    const i = v.lastIndexOf(" ");
    inn.value = i < 0 ? "" : v.slice(0, i);
    if (inn.value) { renderHits(); return; }
  }
  if (area) { area = ""; renderHits(); }
}

async function refreshJobs() { await kernel.call("net.refresh"); }

// Ops accepts paths as arrays or slash-strings; normalise once here.
const segs = (p) => Array.isArray(p) ? p : String(p || "").replace(/^\/+/, "").split("/").filter(Boolean);

const api = {
  async help(cmd) {
    const name = typeof cmd === "string" ? cmd : (cmd && cmd.cmd) || "";
    const row = name ? cmdRow(name) : null;
    if (row) return { cmd: row.key, hint: row.hint || "", sig: row.sig || "" };
    const cat = catalog();
    return {
      what: "OS console over kernel.catalog() — area › cmd › target · Go. Undoc’d cmds still run.",
      areas: cat.areas.map((a) => a.id + (a.hint ? " — " + a.hint : "")),
      here: area || "top",
      methods: (area ? areaItems(area) : allCmdItems()).map((it) => it.key + (it.hint && it.hint !== "run" ? " " + it.hint : "")),
    };
  },
  async catalog() { return omitIdentityFile(await kernel.catalog()); },
  async whoami() { return { traceid: kernel.id.traceid, pub: kernel.id.pubHex }; },
  async myProfile() {
    const path = kernel.trust.profileHome();
    const filer = (LT.DEFAULTS && LT.DEFAULTS.filerPath) || ["hub", "engine", "filer"];
    try { await kernel.call("shell.open", [filer, { title: "profile", start: path }]); } catch {}
    return { path };
  },
  async status() {
    const snap = await kernel.call("net.snapshot");
    return {
      who: await api.whoami(),
      portRunning: !!snap.running,
      signalUrl: kernel.config.signalUrl || "",
      opsBridgeUrl: bridgeUrl(),
      denyDirect: await kernel.call("net.denied"),
      snap: {
        presence: snap.presence, authed: snap.authed,
        needHashes: (snap.needHashes || []).length,
        stationPeers: (snap.stationPeers || []).length,
        stats: snap.stats,
      },
    };
  },
  async portStart() { return kernel.call("net.start"); },
  async presence() { return kernel.call("net.presence"); },
  async tagged() { return kernel.call("people.tagged"); },
  async refreshJobs() {
    await refreshJobs();
    return { ok: true, jobs: ((await kernel.call("net.snapshot")).jobs || []).length };
  },
  async need(path, opts) {
    return kernel.call("net.need", [segs(path), opts || {}]);
  },
  async clearNeed(path) {
    await kernel.call("net.clearNeed", segs(path));
    return { ok: true };
  },
  async needStatus() { return kernel.call("net.needStatus"); },
  async capsRelay(on, region) {
    const yes = on === true || on === "true" || on === "yes" || on === 1 || on === "1";
    await kernel.setConfig({ caps: { relay: { offer: yes }, region: region || "" } });
    return { offer: yes, region: region || "", ts: Date.now() };
  },
  async setPathTags(path, tags) {
    const p = segs(path);
    const list = Array.isArray(tags) ? tags : String(tags || "").split(/[,\s]+/).filter(Boolean);
    await kernel.trust.setPathTags(p, list);
    await refreshJobs();
    return { ok: true, path: p, tags: list };
  },
  async setConfig(patch) {
    await kernel.setConfig(patch || {});
    if (patch && patch.opsBridgeUrl != null && $("o-url")) $("o-url").value = bridgeUrl();
    return { ok: true, opsBridgeUrl: bridgeUrl() };
  },
  async tagPeer(pub, opts) {
    const o = opts && typeof opts === "object" ? opts : { tag: opts };
    if (!o.traceid) throw new Error("tagPeer needs pub traceid tag");
    if (!o.tag) throw new Error("tagPeer needs tag");
    await kernel.trust.linkPeer(o.traceid, pub, o.tag, { seedPaths: o.seedPaths });
    kernel.greet.nudge(pub).catch(() => {});
    await refreshJobs();
    return { pub, tags: await kernel.trust.tagsOf(pub) };
  },
  async denyDirect(pubs) { return kernel.call("net.deny", pubs || []); },
  async allowDirect(pubs) { return kernel.call("net.allow", pubs || []); },
  async putRand(path, bytes) {
    const n = Math.max(1, Math.min(64 * 1024 * 1024, +bytes || 256 * 1024));
    const bin = new Uint8Array(n);
    for (let i = 0; i < n; i += 65536) crypto.getRandomValues(bin.subarray(i, Math.min(i + 65536, n)));
    const p = segs(path);
    await kernel.db.write(p, bin);
    return { path: "/" + p.join("/"), hash: await kernel.blobs.put(bin), bytes: n };
  },
  async putText(path, text) {
    const p = segs(path);
    const s = String(text ?? "");
    await kernel.db.writeText(p, s);
    return { path: "/" + p.join("/"), hash: await kernel.blobs.put(U.utf8(s)), bytes: U.utf8(s).length };
  },
  async hasPath(path) {
    const p = segs(path);
    const v = await kernel.db.verdict(p);
    const at = await kernel.ledger.at(p.join("\n"));
    for (const c of at || []) {
      if (c.hash && await kernel.blobs.has(c.hash)) {
        const b = await kernel.blobs.get(c.hash);
        return { ok: true, hash: c.hash, bytes: b ? b.length : 0, via: "claim+blob" };
      }
    }
    if (v && v.hash && await kernel.blobs.has(v.hash)) {
      const b = await kernel.blobs.get(v.hash);
      return { ok: true, hash: v.hash, bytes: b ? b.length : 0, via: "verdict" };
    }
    return { ok: false, claims: (at || []).length, verdict: v && v.hash };
  },
  async removePath(path, opts) {
    const p = segs(path);
    const o = opts && typeof opts === "object" ? opts : {};
    const r = await kernel.db.remove(p, o);
    return { ok: true, path: "/" + p.join("/"), tree: !!o.tree, result: r };
  },
  async jobs() {
    return ((await kernel.call("net.snapshot")).jobs || []).map((j) => ({
      peer: (j.peer || "").slice(0, 12),
      path: j.path, freq: j.freq, myFreq: j.myFreq | 0,
      canReq: !!j.canReq, canSup: !!j.canSup, autoBlob: !!j.autoBlob,
      trust: !!j.trust, known: !!j.known, dueIn: j.dueIn, station: !!j.station,
    }));
  },
  async verdictAt(path) {
    const p = segs(path);
    const claims = await kernel.ledger.at(p.join("\n"));
    const verdict = await kernel.db.verdict(p);
    return {
      claims: (claims || []).map((c) => ({ pub: (c.pub || "").slice(0, 12), hash: c.hash || "" })),
      verdict: verdict ? { hash: verdict.hash, votes: verdict.votes } : null,
    };
  },
  async stats() {
    const s = await kernel.call("net.snapshot");
    return {
      rounds: s.stats.rounds, refused: s.stats.refused, banned: s.stats.banned,
      blobsIn: s.stats.blobsIn, blobsOut: s.stats.blobsOut,
      claimsIn: s.stats.claimsIn, need: (s.needHashes || []).length,
      authed: s.authed, jobs: (s.jobs || []).length,
      stationPeers: (s.stationPeers || []).length,
    };
  },
  async benchPull(path, timeoutMs) {
    const p = segs(path);
    const key = p.join("\n");
    const t0 = Date.now();
    await kernel.call("net.need", [p, { subtree: false }]);
    await kernel.call("net.start");
    const deadline = t0 + (timeoutMs || 60000);
    let last = null;
    while (Date.now() < deadline) {
      const at = await kernel.ledger.at(key).catch(() => []);
      for (const c of at || []) {
        if (!c.hash) continue;
        if (await kernel.blobs.has(c.hash)) {
          const bytes = await kernel.blobs.get(c.hash);
          return { ok: true, ms: Date.now() - t0, hash: c.hash, bytes: bytes ? bytes.length : 0, via: "claim+blob", stats: (await kernel.call("net.snapshot")).stats };
        }
        kernel.call("net.noteNeed", [c.hash, "", key]);
      }
      const v = await kernel.db.verdict(p).catch(() => null);
      if (v && v.hash && await kernel.blobs.has(v.hash)) {
        return { ok: true, ms: Date.now() - t0, hash: v.hash, local: true, via: "verdict", stats: (await kernel.call("net.snapshot")).stats };
      }
      last = await kernel.call("net.needStatus");
      const hashes = (last.needs || []).flatMap((n) => n.hashes || []);
      if (hashes.length && hashes.every((h) => h.pct === 100 || h.done)) {
        return { ok: true, ms: Date.now() - t0, hashes, via: "needStatus", stats: (await kernel.call("net.snapshot")).stats };
      }
      if (v && v.hash && !(await kernel.blobs.has(v.hash))) kernel.call("net.noteNeed", [v.hash, "", key]);
      await U.sleep(300);
    }
    return { ok: false, ms: Date.now() - t0, last, stats: (await kernel.call("net.snapshot")).stats };
  },
  async blobStat(hash) {
    const h = String(hash || "");
    const has = await kernel.blobs.has(h);
    const prog = await kernel.blobs.progress(h);
    const bytes = has ? ((await kernel.blobs.get(h)) || []).length : 0;
    const s = await kernel.call("net.snapshot");
    return { has, bytes, have: (prog && prog.have) || [], total: prog && prog.total, rounds: s.stats.rounds, blobsIn: s.stats.blobsIn, authed: s.authed };
  },
  async noteHolder(hash, pub, path) {
    const pathKey = Array.isArray(path) ? path.join("\n") : String(path || "").replace(/\//g, "\n");
    await kernel.call("net.noteNeed", [String(hash || ""), String(pub || ""), pathKey]);
    const snap = await kernel.call("net.snapshot");
    const row = (snap.needHashes || []).find((n) => n.hash === String(hash || ""));
    return { holders: row && row.holders ? row.holders.length : 0 };
  },
  async svc() { return await kernel.svcList(); },
  async call(ref, params) {
    if (LT.identityFileOp && (LT.identityFileOp(ref) || LT.identityFileOp("call", [ref, params])))
      throw new Error("not available");
    return kernel.call(ref, params);
  },
  async bridge(action, value) {
    const a = String(action || "status").trim();
    if (!a || a === "status") return { url: bridgeUrl(), state: ($("o-st") && $("o-st").textContent) || "BRG off", wanted: brWanted };
    if (a === "reconnect" || a === "on") { clearTimeout(timer); connectBridge(); return { ok: true, url: bridgeUrl() }; }
    if (a === "off") {
      disconnectBridge();
      return { ok: true, state: "off" };
    }
    if (a === "url" || a === "save") {
      const url = String(value || "").trim();
      if (!url || !/^wss?:\/\//i.test(url)) throw new Error("ws:// url");
      await kernel.setConfig({ opsBridgeUrl: url });
      if ($("o-url")) $("o-url").value = url;
      clearTimeout(timer);
      connectBridge();
      return { ok: true, url };
    }
    throw new Error("bridge status|reconnect|off|url");
  },
};

const OPS_DOCS = {
  _hint: "console helpers · Bridge LLM pipe",
  help: { hint: "list catalog / one cmd", sig: "[cmd]", readOnly: true },
  catalog: { hint: "kernel.catalog() snapshot", sig: "", readOnly: true },
  whoami: { hint: "this entity", sig: "", readOnly: true },
  myProfile: { hint: "open profile in filer", sig: "" },
  status: { hint: "who + port + deny", sig: "", readOnly: true },
  svc: { hint: "svcList()", sig: "", readOnly: true },
  portStart: { hint: "net.start", sig: "" },
  presence: { hint: "net.presence", sig: "", readOnly: true },
  tagged: { hint: "people.tagged", sig: "", readOnly: true },
  refreshJobs: { hint: "net.refresh", sig: "" },
  jobs: { hint: "job rows", sig: "", readOnly: true },
  stats: { hint: "port stats", sig: "", readOnly: true },
  needStatus: { hint: "net.needStatus", sig: "", readOnly: true },
  hasPath: { hint: "local blob?", sig: "<path>", readOnly: true },
  removePath: { hint: "db.remove (opts.tree)", sig: "<path> [opts]" },
  putText: { hint: "write text", sig: "<path> <text>" },
  putRand: { hint: "write random bytes", sig: "<path> [bytes]" },
  verdictAt: { hint: "claims + verdict", sig: "<path>", readOnly: true },
  need: { hint: "net.need", sig: "<path>" },
  clearNeed: { hint: "net.clearNeed", sig: "<path>" },
  capsRelay: { hint: "toggle relay offer", sig: "<on> [region]" },
  setPathTags: { hint: "path tags", sig: "<path> <tags>" },
  setConfig: { hint: "kernel.setConfig", sig: "<json>" },
  tagPeer: { hint: "trust.linkPeer wrap", sig: "<pub> <traceid> <tag>" },
  denyDirect: { hint: "net.deny", sig: "<pub…>" },
  allowDirect: { hint: "net.allow", sig: "<pub…>" },
  benchPull: { hint: "need until local", sig: "<path> [ms]" },
  blobStat: { hint: "blob progress", sig: "<hash>", readOnly: true },
  noteHolder: { hint: "net.noteNeed", sig: "<hash> <pub> [path]" },
  call: { hint: "kernel.call any svc", sig: "<ref> [json]" },
  bridge: { hint: "LLM pipe", sig: "[status|reconnect|off|url] [ws]" },
};

kernel.svc("ops", api, OPS_DOCS);

function packTagPeer(params) {
  if (Array.isArray(params) && params.length >= 3) return [params[0], { traceid: params[1], tag: params[2] }];
  if (Array.isArray(params)) return params;
  return [params.pub || params, params];
}

async function dispatch(method, params) {
  const m = String(method || "");
  // identity.export/import read the secret — no RPC, not even from this console.
  if (LT.identityFileOp && LT.identityFileOp(m, params)) throw new Error("not available");
  const ref = m.includes(".") ? m : "ops." + m;
  const ns = ref.split(".")[0];
  const name = ref.slice(ns.length + 1);
  if (name.startsWith("_")) throw new Error("private: " + m);
  if (ns !== "ops") return kernel.call(ref, params);
  const bag = api;
  if (!Object.prototype.hasOwnProperty.call(bag, name) || typeof bag[name] !== "function") throw new Error("unknown: " + m);
  if (params == null) return bag[name].call(bag);
  if (typeof params !== "object") return bag[name].call(bag, params);
  if (name === "putRand" || name === "putText") {
    if (Array.isArray(params)) return bag[name].call(bag, params[0], params[1]);
    return bag[name].call(bag, params.path, name === "putRand" ? params.bytes : params.text);
  }
  if (name === "hasPath" || name === "removePath" || name === "verdictAt") {
    if (Array.isArray(params)) return bag[name].call(bag, params[0], params[1]);
    return bag[name].call(bag, params.path || params, params.opts);
  }
  if (name === "jobs" || name === "stats") return bag[name].call(bag);
  if (name === "capsRelay") {
    if (Array.isArray(params)) return bag[name].call(bag, params[0], params[1]);
    return bag[name].call(bag, params.on, params.region);
  }
  if (name === "need" || name === "clearNeed" || name === "benchPull") {
    if (Array.isArray(params)) return bag[name].call(bag, params[0], params[1]);
    if (typeof params === "string") return bag[name].call(bag, params);
    return bag[name].call(bag, params.path || params, params.opts || params.timeoutMs);
  }
  if (name === "denyDirect" || name === "allowDirect") {
    if (Array.isArray(params)) return bag[name].call(bag, params);
    return bag[name].call(bag, params.pubs || []);
  }
  if (name === "tagPeer") {
    const [pub, opts] = packTagPeer(params);
    return bag[name].call(bag, pub, opts);
  }
  if (name === "setPathTags") {
    if (Array.isArray(params)) return bag[name].call(bag, params[0], params[1]);
    return bag[name].call(bag, params.path || params, params.tags);
  }
  if (name === "setConfig") return bag[name].call(bag, Array.isArray(params) ? params[0] : params);
  if (name === "blobStat") return bag[name].call(bag, Array.isArray(params) ? params[0] : (params.hash || params));
  if (name === "noteHolder") {
    if (Array.isArray(params)) return bag[name].call(bag, params[0], params[1], params[2]);
    return bag[name].call(bag, params.hash, params.pub, params.path);
  }
  if (name === "call") {
    if (Array.isArray(params)) return bag[name].call(bag, params[0], params[1]);
    return bag[name].call(bag, params.ref || params.method, params.params);
  }
  if (name === "bridge" || name === "help") {
    if (Array.isArray(params)) return bag[name].apply(bag, params);
    if (name === "help") return bag[name].call(bag, params.cmd || params);
    return bag[name].call(bag, params.action || params, params.value || params.url);
  }
  if (Array.isArray(params)) return params.length ? bag[name].apply(bag, params) : bag[name].call(bag);
  if (!Object.keys(params).length) return bag[name].call(bag);
  return bag[name].call(bag, params);
}

let ws = null;
let timer = null;
let brWanted = false;
function setSt(t) {
  const el = $("o-st");
  if (!el) return;
  el.textContent = t;
  el.className = String(t).indexOf("on") >= 0 && String(t).indexOf("off") < 0 ? "ok" : "dim";
}
function disconnectBridge() {
  brWanted = false;
  clearTimeout(timer);
  try { if (ws) ws.close(); } catch {}
  ws = null;
  setSt("BRG off");
}
function connectBridge() {
  brWanted = true;
  try { if (ws) ws.close(); } catch {}
  const url = bridgeUrl();
  setSt("BRG …");
  try { ws = new WebSocket(url); }
  catch { setSt("BRG fail"); if (brWanted) timer = setTimeout(connectBridge, 8000); return; }
  ws.onopen = () => {
    const id = "lt-" + kernel.id.pubHex.slice(0, 10);
    ws.send(JSON.stringify({ type: "hello", id, meta: { traceid: kernel.id.traceid, pub: kernel.id.pubHex, href: location.href } }));
    setSt("BRG on");
  };
  ws.onclose = () => {
    setSt("BRG off");
    if (brWanted) timer = setTimeout(connectBridge, 8000);
  };
  ws.onerror = () => {};
  ws.onmessage = async (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === "rpc" && m.id) {
      try {
        const result = await dispatch(m.method, m.params);
        ws.send(JSON.stringify({ type: "rpc_result", id: m.id, result }));
      } catch (e) {
        ws.send(JSON.stringify({ type: "rpc_result", id: m.id, error: String(e.message || e) }));
      }
    }
  };
}

function coerceParams(name, params) {
  if (!Array.isArray(params)) return params;
  const sig = sigOf(name) || "";
  if (sig.includes("<text>") && params.length > 2) return [params[0], params.slice(1).join(" ")];
  return params;
}

async function runLine(line) {
  const parsed = parseLine(line);
  if (!parsed) return;
  if (parsed.jsonErr) { pushLog(line, parsed.name, null, parsed.jsonErr); return; }
  const t0 = U.now();
  try {
    const result = await dispatch(parsed.name, coerceParams(parsed.name, parsed.params));
    pushLog(line, parsed.name, result, null, U.now() - t0);
    saveRec(parsed.name);
    paintHud();
    paintNt();
  } catch (e) {
    pushLog(line, parsed.name, null, e.message || e, U.now() - t0);
  }
  inn.value = "";
  renderHits();
}

async function paintHud() {
  try {
    const s = await kernel.call("net.snapshot");
    const el = $("o-port");
    if (el) {
      el.textContent = s.running ? "PORT ON  j" + ((s.jobs || []).length) : "PORT OFF";
      el.className = s.running ? "ok" : "dim";
    }
  } catch {}
  try {
    const n = await kernel.call("notify.unread");
    const el = $("o-nu");
    if (el) { el.textContent = "N" + n; el.className = n ? "bad" : "dim"; }
  } catch {}
}

async function paintNt() {
  if (!ntEl) return;
  let rows = [];
  try { rows = await kernel.call("notify.list"); } catch { ntEl.innerHTML = `<div class="empty">notify offline</div>`; ntEl.classList.remove("off"); applyLay(); return; }
  const unread = (rows || []).filter((r) => !(r.seen && r.seen.state === "read"));
  const show = (unread.length ? unread : rows).slice(0, 5);
  if (!show.length) {
    ntEl.innerHTML = "";
    ntEl.classList.add("off");
    applyLay();
    return;
  }
  ntEl.classList.remove("off");
  applyLay();
  ntEl.innerHTML = show.map((r) => {
    const note = r.note || {};
    const fresh = !(r.seen && r.seen.state === "read");
    return `<div data-id="${esc(r.id)}" data-fresh="${fresh ? "1" : "0"}"><span class="t">${esc(note.title || r.id)}</span><span class="b">${esc(note.body || "")}</span></div>`;
  }).join("");
  ntEl.querySelectorAll("[data-id]").forEach((el) => {
    el.onclick = async () => {
      const id = el.getAttribute("data-id");
      try { await kernel.call("notify.mark", [id, "read"]); } catch {}
      const row = (rows || []).find((x) => x.id === id);
      const open = row && row.note && row.note.open;
      if (open && open.path && open.path.length) {
        try { await kernel.call("shell.open", [open.path, { cmd: open.cmd || "", arg: open.arg || "" }]); } catch {}
      }
      paintNt(); paintHud();
    };
  });
}

function paintBridgeHow() {
  const el = $("o-br-how");
  if (el) el.innerHTML = bridgeHow(hostOs());
  const dl = $("o-dl");
  if (dl) {
    const os = hostOs();
    dl.textContent =
      os === "win" ? "Download · Windows"
      : os === "mac" ? "Download · macOS"
      : os === "linux" ? "Download · Linux"
      : "Download · script";
  }
}
$("o-br").onclick = () => {
  const on = $("o-bridge").classList.toggle("on");
  if (on) paintBridgeHow();
};
$("o-bx").onclick = () => $("o-bridge").classList.remove("on");
$("o-re").onclick = () => { clearTimeout(timer); connectBridge(); };
$("o-save").onclick = () => api.bridge("url", $("o-url").value).catch((e) => pushLog("bridge", "bridge", null, e.message));
$("o-dl").onclick = () => {
  downloadBridgePack().catch((e) => pushLog("bridge", "download", null, e.message || e));
};
$("o-dl-js").onclick = () => {
  saveFile("eus-ops-bridge.js", bridgeScript()).catch((e) => pushLog("bridge", "download", null, e.message || e));
};
$("o-dl-mcp").onclick = () => {
  (async () => {
    await saveFile("eus-ops-mcp.js", mcpScript());
    await saveFile("eus-ops-mcp.example.json", JSON.stringify({
      mcpServers: {
        "eus-ops": {
          command: "node",
          args: ["REPLACE/WITH/PATH/eus-ops-mcp.js"],
          env: { OPS_BRIDGE: "http://127.0.0.1:3794" },
        },
      },
    }, null, 2) + "\n");
  })().catch((e) => pushLog("bridge", "download", null, e.message || e));
};
$("o-go").onclick = () => {
  const parsed = parseLine(inn.value);
  if (!readyToSend(parsed, inn.value)) { renderHits(); return; }
  runLine(inn.value);
};
$("o-back").onclick = () => back();
inn.oninput = () => { hitSel = 0; renderHits(); };
inn.addEventListener("keyup", () => renderHits());
inn.onkeydown = (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const raw = inn.value;
    const parsed = parseLine(raw);
    if (!readyToSend(parsed, raw)) {
      const btn = hitsEl.querySelectorAll("button")[hitSel];
      if (btn) btn.click();
      return;
    }
    runLine(raw);
    return;
  }
  if (e.key === "Tab") {
    e.preventDefault();
    const btn = hitsEl.querySelectorAll("button")[hitSel];
    if (btn) btn.click();
    return;
  }
  if (e.key === "ArrowDown") { e.preventDefault(); hitSel = Math.min(hits.length - 1, hitSel + 1); renderHits(); return; }
  if (e.key === "ArrowUp") { e.preventDefault(); hitSel = Math.max(0, hitSel - 1); renderHits(); return; }
  if (e.key === "Escape") { e.preventDefault(); back(); return; }
};

let ntOff = null;
try {
  const root = (LT.PATHS && LT.PATHS.ACTIVITY) || ["activity"];
  ntOff = kernel.db.watch(root, () => { paintNt(); paintHud(); });
} catch {}
const hudT = setInterval(() => { paintHud(); }, 4000);
const svcOff = kernel.on("svc", () => {
  clearTimeout(catT);
  catT = setTimeout(refreshCatalog, 150);
});

$("o-url").value = bridgeUrl();
connectBridge();
renderHits();
refreshCatalog();
paintHud();
paintNt();

return () => {
  brWanted = false;
  clearTimeout(timer);
  clearTimeout(catT);
  clearInterval(hudT);
  if (ntOff) ntOff();
  svcOff();
  try { ws && ws.close(); } catch {}
  kernel.svc("ops", null);
};
});
