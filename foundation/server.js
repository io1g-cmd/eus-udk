// EUSS — signal + emergency GPRS-rate bridge (wss://euss.myeus.com → :3793).
// Legacy standalone. The same session machine lives in euss-protocol.js and runs
// inside EUS as /hub/engine/port/foundation/signal on a service host.
"use strict";
const http = require("http");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");
const { createEuss, MSG_MAX } = require("./euss-protocol");

const PORT = Number(process.env.EUSS_PORT || 3793);
// Behind a reverse proxy or tunnel on the same machine; set EUSS_HOST to expose it directly.
const HOST = process.env.EUSS_HOST || "127.0.0.1";
const BRIDGE_BPS = Math.max(512, Number(process.env.EUSS_BRIDGE_BPS || 3072) | 0);

const SPKI = Buffer.from("302a300506032b6570032100", "hex");
function verify(pubHex, msg, sigHex) {
  try {
    const pub = Buffer.from(pubHex, "hex");
    const sig = Buffer.from(sigHex, "hex");
    if (pub.length !== 32 || sig.length !== 64) return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, pub]), format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(msg), key, sig);
  } catch { return false; }
}

function clientIp(req) {
  const x = req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"];
  if (x) return String(x).split(",")[0].trim().replace(/^::ffff:/, "");
  return String(req.socket.remoteAddress || "0.0.0.0").replace(/^::ffff:/, "");
}

const euss = createEuss({ verify, bps: BRIDGE_BPS });

function send(ws, o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
async function deliver(list) {
  for (const r of list || []) send(r.conn, r.msg);
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(euss.health()));
    return;
  }
  res.writeHead(404); res.end();
});
const wss = new WebSocketServer({ server, perMessageDeflate: false, maxPayload: MSG_MAX });

wss.on("connection", (ws, req) => {
  const ip = clientIp(req);
  euss.open(ws, ip);
  const ping = setInterval(() => { try { if (ws.readyState === 1) ws.ping(); } catch {} }, 25000);
  let tail = Promise.resolve();
  ws.on("message", (raw) => {
    tail = tail.then(async () => {
      let m;
      try { m = JSON.parse(String(raw)); } catch { return; }
      await deliver(await euss.message(ws, m));
    }).catch(() => {});
  });
  ws.on("close", () => {
    clearInterval(ping);
    deliver(euss.close(ws));
  });
});

const sweep = setInterval(() => euss.sweep(), 60000);
if (sweep.unref) sweep.unref();

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    console.error("euss port " + PORT + " already in use");
    process.exit(1);
  }
  console.error(err);
  process.exit(1);
});
server.listen(PORT, HOST, () => console.log("euss :" + PORT + " bridge=" + BRIDGE_BPS + "B/s"));
process.on("SIGINT", () => { server.close(); process.exit(0); });
process.on("SIGTERM", () => { server.close(); process.exit(0); });
