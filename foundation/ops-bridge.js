// ops-bridge — agent CLI ↔ browser ops app (WS + HTTP JSON-RPC).
"use strict";
const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.OPS_BRIDGE_PORT || 3794);
const HOST = process.env.OPS_BRIDGE_HOST || "127.0.0.1";
const agents = new Map(); // id → { ws, meta, last }
const pending = new Map(); // id → { resolve, reject, t }
let seq = 0;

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
    id,
    online: a.ws.readyState === 1,
    ageMs: now - (a.last || 0),
    meta: a.meta || {},
  }));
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
  if (!a || a.ws.readyState !== 1) return Promise.reject(new Error("agent offline: " + agentId));
  const id = "r" + (++seq);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error("timeout " + method));
    }, timeoutMs);
    pending.set(id, { resolve, reject, t });
    a.ws.send(JSON.stringify({ type: "rpc", id, method, params: params || {} }));
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return j(res, 204, {});
  const u = new URL(req.url || "/", "http://127.0.0.1");
  if (req.method === "GET" && u.pathname === "/health") {
    return j(res, 200, { ok: true, agents: listAgents(), port: PORT });
  }
  if (req.method === "GET" && u.pathname === "/agents") {
    return j(res, 200, { agents: listAgents() });
  }
  if (req.method === "POST" && u.pathname === "/rpc") {
    let body = "";
    for await (const c of req) body += c;
    let msg;
    try { msg = JSON.parse(body || "{}"); }
    catch { return j(res, 400, { error: "bad json" }); }
    if (identityFileRpc(msg.method, msg.params)) return j(res, 403, { ok: false, error: "not available" });
    const agentId = msg.agent || msg.agentId || (listAgents()[0] && listAgents()[0].id);
    if (!agentId) return j(res, 503, { error: "no agents" });
    try {
      const result = await callAgent(agentId, msg.method, msg.params, msg.timeoutMs || 20000);
      return j(res, 200, { ok: true, agent: agentId, result });
    } catch (e) {
      return j(res, 504, { ok: false, error: String(e.message || e) });
    }
  }
  j(res, 404, { error: "use GET /health|/agents or POST /rpc" });
});

const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws) => {
  let agentId = null;
  ws.on("message", (raw) => {
    let m;
    try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.type === "hello") {
      agentId = String(m.id || ("a" + Date.now()));
      agents.set(agentId, { ws, meta: m.meta || {}, last: Date.now() });
      ws.send(JSON.stringify({ type: "hello_ok", id: agentId }));
      return;
    }
    if (m.type === "pong" || m.type === "ping") {
      const a = agentId && agents.get(agentId);
      if (a) a.last = Date.now();
      if (m.type === "ping") ws.send(JSON.stringify({ type: "pong" }));
      return;
    }
    if (m.type === "rpc_result" && m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      clearTimeout(p.t);
      if (m.error) p.reject(new Error(m.error));
      else p.resolve(m.result);
      return;
    }
    if (m.type === "meta" && agentId) {
      const a = agents.get(agentId);
      if (a) { a.meta = Object.assign({}, a.meta, m.meta || {}); a.last = Date.now(); }
    }
  });
  ws.on("close", () => {
    if (agentId) agents.delete(agentId);
  });
});

server.listen(PORT, HOST, () => {
  console.log("[ops-bridge] http://" + HOST + ":" + PORT + "  ws://" + HOST + ":" + PORT + "/ws");
});
