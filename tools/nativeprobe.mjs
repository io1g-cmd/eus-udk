#!/usr/bin/env node
/**
 * Native probe — real sockets, no browser. Boots EUS P2P nodes in Node, each behind its own
 * foundation/native-host.js (the same EUSNative contract the iOS shell and NW.js expose),
 * signals through EUSS (a local foundation/server.js by default, or --euss <wss url>), and checks:
 *   1. pair: EUSS pairing → `nx` negotiation → native TCP pipe → pubkey auth
 *   2. bulk: --mb MiB one way over sendAsync (host backpressure), MiB/s
 *   3. fan:  node 0 → every other node concurrently, aggregate MiB/s
 *   4. fallback: native off on one side → bridge still carries a small frame
 * Usage: node tools/nativeprobe.mjs [--nodes 3] [--mb 32] [--euss wss://euss.example] [--no-fallback]
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { createRequire } from "module";
import { spawn } from "child_process";
import net from "net";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const requireF = createRequire(join(root, "foundation", "package.json"));
const { createNativeHost } = requireF("./native-host.js");

const arg = (name, dflt) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : dflt;
};
const NODES = Math.max(2, Number(arg("nodes", 3)) | 0);
const MB = Math.max(1, Number(arg("mb", 32)) | 0);
const EUSS = arg("euss", "");
const FALLBACK = !process.argv.includes("--no-fallback");
const CHUNK = 256 * 1024;

globalThis.window = globalThis;
if (typeof globalThis.WebSocket === "undefined") globalThis.WebSocket = requireF("ws");
for (const f of ["sys/seed.js", "linetree.js", "sys/paths.js", "core/util.js", "core/ed25519.js",
    "core/identity.js", "net/native.js", "net/p2p.js"])
  (0, eval)(readFileSync(join(root, f), "utf8"));
const { LT } = globalThis;
const { U } = LT;

const report = { ok: false, euss: EUSS || "local", nodes: NODES, mb: MB, phases: {} };
const nodes = [];
let eussProc = null;

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
    s.on("error", rej);
  });
}

async function startLocalEuss() {
  const port = await freePort();
  eussProc = spawn(process.execPath, [join(root, "foundation", "server.js")], {
    env: Object.assign({}, process.env, { EUSS_PORT: String(port) }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("local euss did not start")), 8000);
    eussProc.stdout.on("data", (d) => { if (String(d).includes("euss :")) { clearTimeout(t); res(); } });
    eussProc.on("exit", (c) => { clearTimeout(t); rej(new Error("euss exited " + c)); });
  });
  return "ws://127.0.0.1:" + port;
}

async function bootNode(i, signalUrl) {
  const tag = "np" + i + "-" + U.uid().slice(0, 6);
  const id = await LT.deriveIdentity([tag, tag, tag], tag + "@probe");
  const host = createNativeHost({ loopback: !EUSS });
  globalThis.EUSNative = host;
  const p2p = new LT.P2P(id, { signalUrl });
  delete globalThis.EUSNative;
  const got = { bytes: 0, frames: 0, last: 0 };
  p2p.onFrame = (peer, h, payload) => {
    if (h.t !== "probe.blk" && h.t !== "probe.ping") return;
    got.frames++;
    got.bytes += payload.length;
    got.last = Date.now();
  };
  if (!(await p2p.whenReady(10000))) throw new Error(tag + " EUSS login timed out");
  return { i, tag, id, host, p2p, got };
}

async function connect(a, b, timeoutMs = 15000) {
  const pubs = await a.p2p.listByTraceid(b.id.traceid);
  const hit = pubs.find((p) => p.pub === b.id.pubHex);
  if (!hit) throw new Error(b.tag + " not listed on EUSS");
  return a.p2p.connectTidPub(b.id.traceid, b.id.pubHex, timeoutMs);
}

async function pump(peer, dest, bytes) {
  const chunk = new Uint8Array(CHUNK);
  for (let i = 0; i < chunk.length; i++) chunk[i] = (i * 13 + 5) & 0xff;
  const want = dest.got.bytes + bytes;
  const t0 = Date.now();
  for (let sent = 0, n = 0; sent < bytes; sent += CHUNK, n++) {
    const part = bytes - sent >= CHUNK ? chunk : chunk.subarray(0, bytes - sent);
    if (!(await peer.sendAsync({ t: "probe.blk", n }, part))) throw new Error("send refused");
  }
  while (dest.got.bytes < want) {
    if (Date.now() - t0 > 120000) throw new Error("bulk stalled at " + dest.got.bytes + "/" + want);
    await U.sleep(5);
  }
  const ms = Date.now() - t0;
  return { bytes, ms, mibps: +(bytes / 1048576 / (ms / 1000)).toFixed(1) };
}

try {
  const signalUrl = EUSS || (await startLocalEuss());
  report.signal = signalUrl;
  for (let i = 0; i < NODES; i++) nodes.push(await bootNode(i, signalUrl));

  // 1. pair
  const [a, b] = nodes;
  const t0 = Date.now();
  const pa = await connect(a, b);
  report.phases.pair = { ms: Date.now() - t0, via: pa && pa._via, authed: !!(pa && pa.authed) };
  if (!pa || !pa.authed || pa._via !== "native") throw new Error("pair: " + JSON.stringify(report.phases.pair));

  // 2. bulk
  report.phases.bulk = await pump(pa, b, MB * 1048576);

  // 3. fan
  const rest = nodes.slice(1);
  const peers = await Promise.all(rest.map((n) => connect(a, n)));
  report.phases.fan = { vias: peers.map((p) => p && p._via) };
  if (peers.some((p) => !p || p._via !== "native")) throw new Error("fan: " + JSON.stringify(report.phases.fan));
  const per = Math.max(1, Math.floor(MB / rest.length)) * 1048576;
  const tf = Date.now();
  await Promise.all(peers.map((p, k) => pump(p, rest[k], per)));
  const fms = Date.now() - tf;
  Object.assign(report.phases.fan, {
    each: per, ms: fms, aggMibps: +((per * rest.length) / 1048576 / (fms / 1000)).toFixed(1),
  });

  // 4. fallback — a plain-browser peer (no native host) must still be reachable.
  if (FALLBACK) {
    const plainIdx = NODES;
    const tag = "np" + plainIdx + "-plain";
    const id = await LT.deriveIdentity([tag, tag, tag], tag + "@probe");
    const plain = { i: plainIdx, tag, id, p2p: new LT.P2P(id, { signalUrl }), got: { bytes: 0, frames: 0 } };
    plain.p2p.onFrame = (peer, h, payload) => { if (h.t === "probe.ping") { plain.got.frames++; plain.got.bytes += payload.length; } };
    await plain.p2p.whenReady(10000);
    nodes.push(plain);
    const tb = Date.now();
    const pp = await connect(a, plain, 30000);
    const via = pp && pp._via;
    let delivered = false;
    let deliverMs = null;
    if (pp && pp.authed) {
      const td = Date.now();
      await pp.sendAsync({ t: "probe.ping" }, new Uint8Array(1024).fill(9));
      for (let k = 0; k < 900 && !plain.got.frames; k++) await U.sleep(50);
      delivered = plain.got.frames > 0;
      if (delivered) deliverMs = Date.now() - td;
    }
    report.phases.fallback = { via, authed: !!(pp && pp.authed), delivered, deliverMs, ms: Date.now() - tb,
      bridge: !!a.p2p._bridge, backlog: a.p2p.bridgeBacklog() };
    if (!delivered || via === "native") throw new Error("fallback: " + JSON.stringify(report.phases.fallback));
  }

  report.ok = true;
} catch (e) {
  report.error = String((e && e.message) || e);
} finally {
  for (const n of nodes) { try { n.p2p.close(); } catch {} try { n.host && n.host.shutdown(); } catch {} }
  if (eussProc) eussProc.kill();
}
console.log(JSON.stringify(report));
process.exit(report.ok ? 0 : 2);
