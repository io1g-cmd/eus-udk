// node test/foundation-host.mjs — EUSS protocol parity, svc gate, multi-signal order, caps roles.
import { readFileSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { createRequire } from "module";
import { spawn, execFileSync } from "child_process";
import http2 from "http2";
import net from "net";
import crypto from "crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const WS = createRequire(join(root, "foundation", "package.json"))("ws");
const { createEuss } = createRequire(join(root, "foundation", "package.json"))("./euss-protocol.js");
const { attachServices } = createRequire(join(root, "foundation", "host", "package.json"))("./svc.js");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};
for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));
(0, eval)(readFileSync(join(root, "foundation/host/boot-services.js"), "utf8"));

const { LT } = globalThis;
const { U } = LT;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

const SPKI = Buffer.from("302a300506032b6570032100", "hex");
function nodeVerify(pubHex, msg, sigHex) {
  try {
    const pub = Buffer.from(pubHex, "hex");
    const sig = Buffer.from(sigHex, "hex");
    if (pub.length !== 32 || sig.length !== 64) return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, pub]), format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(msg), key, sig);
  } catch { return false; }
}

async function loginMsg(id) {
  const t = U.now();
  const sig = U.hex(await id.sign(U.utf8("lt-euss:" + id.traceid + ":" + t)));
  return { type: "login", pub: id.pubHex, tid: id.traceid, t, sig };
}

function script(engine, steps) {
  const conns = new Map();
  const sent = [];
  const api = {
    open(name) { const c = { name }; conns.set(name, c); engine.open(c, "127.0.0.1"); return c; },
    async send(name, msg) {
      const replies = await engine.message(conns.get(name), msg);
      for (const r of replies) sent.push({ to: r.conn.name, msg: r.msg });
      return replies.filter((r) => r.conn.name === name).map((r) => r.msg);
    },
    sent,
  };
  return api;
}

async function parity() {
  const port = await new Promise((r) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const srv = spawn(process.execPath, [join(root, "foundation", "server.js")], {
    env: Object.assign({}, process.env, { EUSS_PORT: String(port), EUSS_BRIDGE_BPS: "3072" }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("euss did not listen")), 8000);
    srv.stdout.on("data", (d) => { if (String(d).includes("euss :")) { clearTimeout(t); res(); } });
    srv.on("exit", () => rej(new Error("euss exited")));
  });
  const engine = createEuss({ verify: nodeVerify, bps: 3072, uid: () => "sid-" + Math.random().toString(16).slice(2) });
  const mem = script(engine);
  const A = await LT.deriveIdentity(["fh-a", "fh-a", "fh-a"], "fh-a@x");
  const B = await LT.deriveIdentity(["fh-b", "fh-b", "fh-b"], "fh-b@x");
  mem.open("a"); mem.open("b");
  const aLogin = await loginMsg(A);
  const bLogin = await loginMsg(B);
  const memA = (await mem.send("a", aLogin))[0];
  const memB = (await mem.send("b", bLogin))[0];
  ok(memA && memA.type === "ok" && memB && memB.type === "ok", "engine accepts signed login");
  ok(engine.ipOf(A.pubHex) === "127.0.0.1" && engine.ipOf("nope") === "", "ipOf returns the current login address");

  function sock(id) {
    const ws = new WS("ws://127.0.0.1:" + port);
    const inbox = [];
    const waiters = [];
    ws.on("message", (raw) => { inbox.push(JSON.parse(String(raw))); for (const w of waiters.splice(0)) w(); });
    const c = {
      send: (m) => ws.send(JSON.stringify(m)),
      async wait(pred, ms = 3000) {
        const end = Date.now() + ms;
        for (;;) {
          const hit = inbox.find(pred);
          if (hit) return hit;
          if (Date.now() > end) return null;
          await new Promise((r) => { waiters.push(r); setTimeout(r, 50); });
        }
      },
      close: () => ws.close(),
    };
    return new Promise((res) => ws.on("open", () => res(c)));
  }
  const sa = await sock();
  const sb = await sock();
  sa.send(aLogin); sb.send(bLogin);
  const liveA = await sa.wait((m) => m.type === "ok" || (m.type === "err" && m.op === "login"));
  const liveB = await sb.wait((m) => m.type === "ok" || (m.type === "err" && m.op === "login"));
  ok(liveA && liveA.type === "ok" && liveB && liveB.type === "ok", "server.js login matches engine (ok)");

  const memList = (await mem.send("a", { type: "list", tid: B.traceid }))[0];
  sa.send({ type: "list", tid: B.traceid });
  const liveList = await sa.wait((m) => m.type === "list");
  ok(memList && memList.pubs.length === 1 && memList.pubs[0].pub === B.pubHex, "engine list finds B");
  ok(liveList && liveList.pubs.length === 1 && liveList.pubs[0].pub === B.pubHex, "server list finds B");

  const memConn = await mem.send("a", { type: "connect", tid: B.traceid, pub: B.pubHex });
  ok(memConn.some((m) => m.type === "connect_pend") && mem.sent.some((s) => s.to === "b" && s.msg.type === "connect_req"), "engine connect asks B");
  const memAck = await mem.send("b", { type: "connect_ack", from: memA.sid });
  ok(memAck.some((m) => m.type === "paired"), "engine ack pairs");

  sa.send({ type: "connect", tid: B.traceid, pub: B.pubHex });
  const req = await sb.wait((m) => m.type === "connect_req");
  ok(!!req, "server connect_req");
  sb.send({ type: "connect_ack", from: liveA.sid });
  ok(!!(await sa.wait((m) => m.type === "paired")), "server paired");

  const ice = (await mem.send("a", { type: "ice" }))[0];
  ok(ice && ice.bridge && ice.bridge.bps === 3072 && Array.isArray(ice.iceServers), "engine ice advertises bridge");
  sa.send({ type: "ice" });
  const liveIce = await sa.wait((m) => m.type === "ice" && m.bridge);
  ok(liveIce && liveIce.bridge.bps === 3072, "server ice bridge bps matches");

  await mem.send("a", { type: "bridge_open", to: memB.sid });
  const framed = (await mem.send("a", { type: "bridge", to: memB.sid, b64: U.b64(U.utf8("hi")) }));
  ok(mem.sent.some((s) => s.to === "b" && s.msg.type === "bridge" && s.msg.b64 && U.text(U.unb64(s.msg.b64)) === "hi"), "engine relays a bridge frame");
  ok(!framed.some((m) => m.type === "err"), "engine bridge frame accepted");

  sa.send({ type: "bridge_open", to: liveB.sid });
  ok(!!(await sa.wait((m) => m.type === "bridge_ok")), "server bridge_ok");
  sa.send({ type: "bridge", to: liveB.sid, b64: U.b64(U.utf8("hi")) });
  const got = await sb.wait((m) => m.type === "bridge");
  ok(got && U.text(U.unb64(got.b64)) === "hi", "server relays the same frame");

  const bad = (await mem.send("a", { type: "login", pub: "aa", tid: "nope", t: 1, sig: "bb" }))[0];
  ok(bad && bad.type === "err" && bad.op === "login", "engine rejects a bad login");
  sa.close(); sb.close();
  srv.kill("SIGTERM");
}

async function gateSvc() {
  const id = await LT.deriveIdentity(["fh-g", "fh-g", "fh-g"], "fh-g@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  const filer = { path: ["hub", "engine", "filer"], name: "filer", key: "hub/engine/filer" };
  const dash = { path: ["hub", "engine", "port", "foundation"], name: "foundation", key: "hub/port/foundation" };
  const sig = { path: ["hub", "engine", "port", "foundation", "signal"], name: "signal", key: "hub/port/foundation/signal" };
  await k.local.set(["os", "svc"], {
    signal: { enabled: true, port: 3893, path: ["hub", "engine", "port", "foundation", "signal"] },
    push: { enabled: true, path: ["hub", "engine", "port", "foundation", "push"] },
  });
  let threw = "";
  try { await LT.Gate.exec(k, filer, "call", ["svc.ws.listen", { port: 9 }]); }
  catch (e) { threw = String(e && e.message || e); }
  ok(/service programs/.test(threw), "svc.ws.listen refused for a normal app");
  threw = "";
  try { await LT.Gate.exec(k, dash, "call", ["svc.ws.listen", { port: 9 }]); }
  catch (e) { threw = String(e && e.message || e); }
  ok(/service programs/.test(threw), "dashboard cannot open a socket");
  threw = "";
  try { await LT.Gate.exec(k, sig, "call", ["svc.ws.listen", { port: 9 }]); }
  catch (e) { threw = String(e && e.message || e); }
  ok(/needs a service host/.test(threw), "signal program without svc host is refused");
  window.EUSNative = {
    invoke(method, params) {
      if (method === "info") return Promise.resolve({ capabilities: ["svc", "p2p.tcp"] });
      if (method === "svc.ws.listen") return Promise.resolve({ id: "w1", port: params.port });
      if (method === "svc.file.write" || method === "svc.file.read") return Promise.resolve({ ok: true, svc: params.svc, name: params.name });
      if (method === "svc.env") return Promise.resolve({ APNS_KEY_ID: "K" });
      return Promise.resolve({ ok: true });
    },
    on() { return () => {}; },
  };
  const listened = await LT.Gate.exec(k, sig, "call", ["svc.ws.listen", { port: 3893 }]);
  ok(listened && listened.id === "w1" && listened.port === 3893, "signal program may listen when the host has svc");
  const file = await LT.Gate.exec(k, sig, "call", ["svc.file.read", { name: "../x", svc: "other" }]);
  ok(file && file.svc === "signal", "file svc name is the program, not the caller's claim");
  const env = await LT.Gate.exec(k, sig, "call", ["svc.env", { keys: ["APNS_KEY_ID", "PATH", "HOME"] }]);
  ok(env && env.APNS_KEY_ID === "K" && !env.PATH && !env.HOME, "env returns only keys the host allowed");
  ok(await LT.Gate.isServiceProgram(k, ["hub", "engine", "port", "foundation", "signal"]), "an allowlisted signal row is a service program");
  ok(await LT.Gate.isServiceProgram(k, ["hub", "engine", "port", "foundation", "push"]), "an allowlisted push row is a service program");
  ok(!(await LT.Gate.isServiceProgram(k, ["hub", "engine", "port", "foundation"])), "the manager path is not a service program");
  const acme = { path: ["hub", "acme", "services", "x"], name: "x", key: "hub/acme/services/x" };
  const acmeMgr = { path: ["hub", "acme", "services"], name: "services", key: "hub/acme/services" };
  threw = "";
  try { await LT.Gate.exec(k, acme, "call", ["svc.ws.listen", { port: 9 }]); }
  catch (e) { threw = String(e && e.message || e); }
  ok(/service programs/.test(threw), "a path that is not allowlisted cannot use svc");
  await k.call("svc.config", { "hub/acme/services/x": { path: ["hub", "acme", "services", "x"], enabled: true, port: 9 } });
  const acmeListen = await LT.Gate.exec(k, acme, "call", ["svc.ws.listen", { port: 9 }]);
  ok(acmeListen && acmeListen.id === "w1" && acmeListen.port === 9, "an allowlisted program at another path may listen");
  const acmeFile = await LT.Gate.exec(k, acme, "call", ["svc.file.read", { name: "a", svc: "other" }]);
  ok(acmeFile && acmeFile.svc === "x", "the svc name is that program's leaf");
  threw = "";
  try { await LT.Gate.exec(k, acmeMgr, "call", ["svc.ws.listen", { port: 9 }]); }
  catch (e) { threw = String(e && e.message || e); }
  ok(/service programs/.test(threw), "the manager of that set cannot open a socket");
  const acmeStatus = await LT.Gate.exec(k, acmeMgr, "call", ["svc.status"]);
  ok(acmeStatus && acmeStatus.host === true, "the manager may read service status");
  threw = "";
  try { await LT.Gate.exec(k, filer, "call", ["svc.peer.on", "push"]); }
  catch (e) { threw = String(e && e.message || e); }
  ok(/service programs/.test(threw), "svc.peer.on refused for a normal app");
  const sub = await LT.Gate.exec(k, sig, "call", ["svc.peer.on", "push"]);
  ok(sub && sub.ns === "push", "a service program may subscribe to a p2p namespace");
  try { k.p2p && k.p2p.close && k.p2p.close(); } catch {}
}

async function signals() {
  const seen = [];
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      seen.push(url);
      setTimeout(() => {
        if (String(url).includes("down")) {
          this.readyState = 3;
          if (this.onclose) this.onclose();
          return;
        }
        this.readyState = 1;
        if (this.onopen) this.onopen();
      }, 5);
    }
    send(data) {
      const m = JSON.parse(data);
      if (m.type === "login") {
        setTimeout(() => {
          if (this.onmessage) this.onmessage({ data: JSON.stringify({ type: "ok", sid: "sid-" + this.url }) });
        }, 5);
      } else if (m.type === "list") {
        setTimeout(() => {
          if (this.onmessage) this.onmessage({ data: JSON.stringify({ type: "list", tid: m.tid, pubs: [{ pub: "ab".repeat(32), sid: "p-" + this.url }] }) });
        }, 5);
      } else if (m.type === "ice") {
        setTimeout(() => {
          if (this.onmessage) this.onmessage({ data: JSON.stringify({ type: "ice", iceServers: [{ urls: "stun:x" }], bridge: { bps: 3072, frameMax: 2048 } }) });
        }, 5);
      }
    }
    close() { this.readyState = 3; }
  }
  const prev = globalThis.WebSocket;
  globalThis.WebSocket = FakeWS;
  const id = await LT.deriveIdentity(["fh-s", "fh-s", "fh-s"], "fh-s@x");
  const p2p = new LT.P2P(id, { signals: ["ws://down.example/a", "ws://good.example/b", "ws://good.example/b"] });
  const ready = await p2p.whenReady(2000);
  ok(ready && p2p._loggedIn, "falls through to the first signal that logs in");
  ok(p2p.signal.url.includes("good.example"), "active URL is the live one");
  ok(seen.filter((u) => u.includes("good.example")).length === 1, "duplicate signal URLs are not dialed twice");
  ok(seen[0].includes("down.example") && seen[1].includes("good.example"), "dial order follows the list");
  const pubs = await p2p.listByTraceid("someone@x", 1000);
  ok(pubs.length === 1 && pubs[0].pub === "ab".repeat(32), "list fans out to the connected signal");
  p2p.close();
  globalThis.WebSocket = prev;
}

async function hostJail() {
  const dir = mkdtempSync(join(tmpdir(), "eus-svc-"));
  const host = attachServices({
    invoke(method) {
      if (method === "info") return Promise.resolve({ capabilities: ["p2p.tcp"] });
      return Promise.resolve({});
    },
    on() { return () => {}; },
    shutdown() {},
  }, { dataDir: dir, env: { APNS_KEY_ID: "K", PATH: "/bin", HOME: "/tmp", EUSS_PORT: "1" } });
  const info = await host.invoke("info");
  ok((info.capabilities || []).includes("svc"), "this host adds svc");
  const env = await host.invoke("svc.env", { keys: ["APNS_KEY_ID", "PATH", "HOME", "EUSS_PORT"] });
  ok(env.APNS_KEY_ID === "K" && env.EUSS_PORT === "1" && !("PATH" in env) && !("HOME" in env), "env allowlist drops PATH and HOME");
  await host.invoke("svc.file.write", { svc: "signal", name: "status.txt", text: "up" });
  const read = await host.invoke("svc.file.read", { svc: "signal", name: "status.txt" });
  ok(read.text === "up", "service file roundtrip");
  let escaped = false;
  try { await host.invoke("svc.file.read", { svc: "signal", name: "../status.txt" }); }
  catch { escaped = true; }
  ok(escaped, "file read cannot leave the service directory");
}

async function relayBudget() {
  let clock = 10000000;
  let n = 0;
  const engine = createEuss({
    verify: () => true,
    now: () => clock,
    uid: () => "sid" + (++n),
  });
  const A = {}, B = {}, C = {};
  engine.open(A, "203.0.113.5");
  engine.open(B, "203.0.113.9");
  engine.open(C, "203.0.113.5");
  const pub = (ch) => ch.repeat(64);
  const login = async (conn, ch, tid) => (await engine.message(conn, {
    type: "login", pub: pub(ch), tid, t: clock, sig: "x",
  }))[0].msg;
  const a = await login(A, "a", "a@x");
  const b = await login(B, "b", "b@x");
  const c = await login(C, "c", "c@x");
  ok(a.type === "ok" && b.type === "ok" && c.type === "ok", "relay budget logins");
  const pair = async (conn, sid) => {
    await engine.message(conn, { type: "connect", tid: "b@x", pub: pub("b") });
    await engine.message(B, { type: "connect_ack", from: sid });
  };
  await pair(A, a.sid);
  await pair(C, c.sid);
  const forwarded = (list) => list.some((r) => r.conn === B && r.msg.type === "ice");
  let burst = 0;
  for (let i = 0; i < 120; i++) {
    if (forwarded(await engine.message(A, { type: "ice", to: b.sid, payload: { candidate: "c" + i } }))) burst++;
  }
  ok(burst === 120, "one pub may burst 120 relay frames");
  const over = await engine.message(A, { type: "ice", to: b.sid, payload: { candidate: "over" } });
  ok(over.length === 0, "the 121st frame is dropped with no error");
  const offer = await engine.message(A, { type: "offer", to: b.sid, payload: { type: "offer", sdp: "v=0" } });
  ok(offer.length === 0, "an offer past the bucket is dropped with no error");
  const other = await engine.message(C, { type: "ice", to: b.sid, payload: { candidate: "from-c" } });
  ok(other.some((r) => r.conn === B && r.msg.payload && r.msg.payload.candidate === "from-c"),
    "the bucket is per pub, so a neighbour on the same IP is not blocked");
  clock += 1000;
  let refilled = 0;
  for (let i = 0; i < 40; i++) {
    if (forwarded(await engine.message(A, { type: "ice", to: b.sid, payload: { candidate: "r" + i } }))) refilled++;
  }
  ok(refilled === 40, "the bucket refills 40 frames per second");
  ok((await engine.message(A, { type: "ice", to: b.sid, payload: { candidate: "past" } })).length === 0,
    "refill stops at the rate");
  clock += 1000;
  const batch = await engine.message(A, { type: "ice", to: b.sid, payload: [{ candidate: "b0" }, { candidate: "b1" }] });
  const got = batch.find((r) => r.conn === B);
  ok(!!got && Array.isArray(got.msg.payload) && got.msg.payload.length === 2 && got.msg.payload[1].candidate === "b1"
    && got.msg.from === a.sid, "a batched ice frame is forwarded as a list");
  const single = await engine.message(A, { type: "ice", to: b.sid, payload: { candidate: "one" } });
  ok(single.some((r) => r.conn === B && r.msg.payload && r.msg.payload.candidate === "one"),
    "a single ice candidate is still forwarded");

  clock += 1000;
  const senders = [];
  for (const ch of ["d", "e", "f", "1"]) {
    const conn = {};
    engine.open(conn, "198.51.100.8");
    const sid = (await login(conn, ch, ch + "@x")).sid;
    await pair(conn, sid);
    senders.push(conn);
  }
  let ipFwd = 0;
  for (const conn of senders) {
    for (let i = 0; i < 100; i++) {
      if (forwarded(await engine.message(conn, { type: "ice", to: b.sid, payload: { candidate: "i" } }))) ipFwd++;
    }
  }
  ok(ipFwd === 400, "one IP may still forward 400 relay frames in a second");
  const flood = await engine.message(senders[0], { type: "ice", to: b.sid, payload: { candidate: "flood" } });
  ok(flood.length === 0, "past 400/s on one IP the frame is dropped with no error");
}

function caps() {
  const neu = LT.normCaps({ relay: true, signal: ["wss://a.example", "http://no", "wss://a.example"], push: { topic: "chat" } });
  ok(neu.relay.offer === true, "relay:true reads as Relay");
  ok(neu.signal.length === 1 && neu.signal[0] === "wss://a.example", "signal urls kept, junk dropped");
  ok(neu.push && neu.push.topic === "chat", "push topic kept");
  const old = LT.normCaps({ relay: { offer: true, maxFanout: 4 } });
  ok(old.relay.offer === true && old.relay.maxFanout === 4 && Array.isArray(old.signal), "old relay object still reads");
  ok(LT.CONFIG_DEFAULTS.signal.signals[0] === "wss://euss.myeus.com", "default signals list");
  ok(Number.isInteger(LT.BOOT_ABI) && LT.BOOT_ABI >= 157, "BOOT_ABI is set");
  ok(!(LT.SEED_SERVICE_APPS || []).some((n) => String(n).indexOf("foundation") >= 0), "foundation packages are not core seeds");
  ok(!(LT.RUNTIME_MODULES || []).some((n) => String(n).indexOf("foundation/") === 0), "core runtime has no foundation engines");
}

async function serviceOnce() {
  const id = await LT.deriveIdentity(["fh-1", "fh-1", "fh-1"], "fh-1@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  const path = ["hub", "engine", "port", "foundation", "push"];
  const owner = { innerHTML: "", isConnected: true, querySelector() { return null; } };
  k._hosts.set(path.join("\n"), owner);
  const other = { innerHTML: "stay", isConnected: true, querySelector() { return null; } };
  await k.run(path, other, { service: true });
  ok(other.innerHTML === "stay" && !other._ltApp, "run refuses a second container for a live service");
  let runs = 0;
  k.canRun = async () => { await new Promise((r) => setTimeout(r, 30)); return true; };
  k.run = async () => { runs++; await new Promise((r) => setTimeout(r, 20)); };
  const oncePath = ["hub", "engine", "port", "foundation", "push-once"];
  const [a, b] = await Promise.all([k.ensureApp(oncePath), k.ensureApp(oncePath)]);
  ok(a === b && runs === 1 && k.live(oncePath), "one program path starts a single host");
  await k.ensureApp(oncePath);
  ok(runs === 1, "a later start of that path does not mount again");
  try { k.p2p && k.p2p.close && k.p2p.close(); } catch {}
}

async function http2Pool() {
  const dir = mkdtempSync(join(tmpdir(), "eus-h2-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-keyout", key, "-out", cert, "-days", "1", "-nodes", "-subj", "/CN=127.0.0.1"], { stdio: "ignore" });
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  let sessions = 0;
  let active = 0;
  let maxActive = 0;
  const live = [];
  const server = http2.createSecureServer({ key: readFileSync(key), cert: readFileSync(cert) });
  server.on("session", (s) => { sessions++; live.push(s); });
  server.on("stream", (stream, headers) => {
    const p = String((headers && headers[":path"]) || "");
    if (p === "/hang") return;
    active++;
    maxActive = Math.max(maxActive, active);
    setTimeout(() => {
      active--;
      try {
        stream.respond({ ":status": 200 });
        stream.end("ok");
      } catch {}
    }, 80);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const host = attachServices({
    invoke() { return Promise.resolve({}); },
    on() { return () => {}; },
    shutdown() {},
  }, { dataDir: dir });
  const hit = (path, timeoutMs) => host.invoke("svc.http2.request", {
    url: "https://127.0.0.1:" + port + path,
    method: "POST",
    body: Buffer.from("x").toString("base64"),
    timeoutMs: timeoutMs || 5000,
  });
  const batch = await Promise.all(Array.from({ length: 8 }, () => hit("/p")));
  ok(batch.every((r) => r && r.status === 200), "eight multiplexed requests all return 200");
  ok(maxActive <= 4 && maxActive >= 1, "in-flight streams stay within the cap");
  ok(sessions === 1, "one session serves the burst");
  live[0].close();
  await new Promise((r) => setTimeout(r, 30));
  const again = await hit("/p");
  ok(again.status === 200 && sessions === 2, "GOAWAY opens one new session and the request completes");
  let timed = "";
  try { await hit("/hang", 1000); } catch (e) { timed = String(e && e.message || e); }
  ok(timed === "timeout", "wall-clock timeout rejects a stuck stream");
  const after = await hit("/p");
  ok(after.status === 200 && sessions === 2, "a timed-out stream leaves the session up");
  host.shutdown();
  await new Promise((r) => server.close(r));
  if (prev == null) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
}

try {
  await parity();
  await relayBudget();
  await gateSvc();
  await serviceOnce();
  await http2Pool();
  await signals();
  await hostJail();
  caps();
} catch (e) {
  fail++;
  console.error("FAIL:", e && e.stack || e);
}
console.log((fail ? "FAIL" : "ok") + " foundation-host " + pass + "/" + (pass + fail));
process.exit(fail ? 1 : 0);
