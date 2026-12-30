// tools/lan-serve.cjs — serve EUS over the LAN so two phones + this computer can join one
// Wi-Fi and test real-network sync and small trust-point sends. Binds 0.0.0.0 and prints
// every reachable URL to open (or scan) on each device.
//
//   node tools/lan-serve.cjs            # http on :8787 (default; works now that identity
//                                       # derives without crypto.subtle on a LAN IP)
//   LAN_PORT=8080 node tools/lan-serve.cjs
//
// Signal stays the shipped default wss://euss.myeus.com (reachable from the LAN), so peers
// discover each other and then connect peer-to-peer over Wi-Fi via WebRTC host candidates.
// To force a LAN-only signal, start foundation/server.js and pass SIGNAL=ws://<lan-ip>:3793
// when opening the app (Ops → Signal), or set it in the URL as ?signal=ws://<lan-ip>:3793.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.LAN_PORT || 8787);
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css", ".json": "application/json", ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".wasm": "application/wasm",
};

// Windows git checkout without symlinks turns hub/glass.js into a one-line path stub; if we
// serve it raw the browser parses it as JS and throws "Invalid regular expression flags".
function isStubBody(buf) {
  if (!buf || buf.length > 200) return false;
  const s = buf.toString("utf8").trim();
  return /^(\/|\.\.\/)[\w./-]+$/.test(s);
}

function lanIps() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces()))
    for (const i of list || [])
      if (i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254.")) out.push({ name, ip: i.address });
  return out;
}

const server = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || "/").split("?")[0]);
  const rel = u === "/" ? "index.html" : u.replace(/^\/+/, "");
  const full = path.normalize(path.join(ROOT, rel));
  if (!full.startsWith(ROOT)) { res.writeHead(403); return res.end("forbidden"); }
  fs.readFile(full, (e, b) => {
    if (e) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("missing " + rel); }
    if (rel.endsWith(".js") && isStubBody(b)) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("symlink stub absent"); }
    res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(b);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  const ips = lanIps();
  console.log("\n  EUS field server up on 0.0.0.0:" + PORT + "\n");
  console.log("  Open these on each device (same Wi-Fi as this computer):");
  console.log("    this computer : http://127.0.0.1:" + PORT + "/");
  for (const { name, ip } of ips) console.log("    phone / other : http://" + ip + ":" + PORT + "/   (" + name + ")");
  console.log("\n  Signal: default wss://euss.myeus.com (peers then connect P2P over Wi-Fi).");
  console.log("  Ctrl-C to stop.\n");
});
