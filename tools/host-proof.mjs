// Local proof: two browsers, one headless-host signal. Prints timings. No secrets.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { chromium } = createRequire(join(root, "tools/node_modules/playwright/index.js"))("playwright");
const signal = process.argv[2] || "ws://127.0.0.1:3793";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon" };

function serve() {
  return new Promise((res) => {
    const s = createServer((req, rq) => {
      const url = decodeURIComponent((req.url || "/").split("?")[0]);
      const rel = url === "/" ? "index.html" : url.replace(/^\/+/, "");
      const file = join(root, rel);
      if (!file.startsWith(root) || !existsSync(file)) { rq.writeHead(404); rq.end("no"); return; }
      rq.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      rq.end(readFileSync(file));
    });
    s.listen(0, "127.0.0.1", () => res(s));
  });
}

async function boot(page, words, tid, url) {
  const t0 = Date.now();
  await page.addInitScript(() => setInterval(() => {
    const b = document.getElementById("inj-skip");
    if (b) b.click();
  }, 200));
  page.setDefaultTimeout(90000);
  console.log("goto", tid);
  await page.goto(url, { waitUntil: "load", timeout: 60000 });
  await page.waitForFunction(() => window.LT && window.LT.deriveIdentity && window.startKernel, null, { timeout: 30000 });
  const info = await page.evaluate(async ({ words, tid, signal }) => {
    const id = await LT.deriveIdentity(words, tid);
    const ok = await startKernel(id, "", { thawed: true });
    if (!ok) throw new Error("boot failed");
    const tLogin = Date.now();
    await kernel.setConfig({ signals: [signal] });
    const ready = await kernel.p2p.whenReady(15000);
    return {
      tid: kernel.id.traceid, pub: kernel.id.pubHex, ready: !!ready,
      logged: !!kernel.p2p._loggedIn, sid: kernel.p2p.sid,
      url: kernel.p2p.signal && kernel.p2p.signal.url, loginMs: Date.now() - tLogin,
    };
  }, { words, tid, signal });
  info.bootMs = Date.now() - t0;
  console.log("booted", tid, info.logged, info.loginMs);
  return info;
}

const server = await serve();
const base = "http://127.0.0.1:" + server.address().port + "/index.html";
const browser = await chromium.launch({
  headless: true,
  args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
});
const out = { signal, base };
try {
  const pa = await (await browser.newContext()).newPage();
  const pb = await (await browser.newContext()).newPage();
  for (const p of [pa, pb]) p.on("pageerror", (e) => console.error("page", e.message));
  const [A, B] = await Promise.all([
    boot(pa, ["proofa", "proofa", "proofa"], "proofa@local", base),
    boot(pb, ["proofb", "proofb", "proofb"], "proofb@local", base),
  ]);
  out.A = A; out.B = B;
  const tList = Date.now();
  const listed = await pa.evaluate(async (tid) => kernel.p2p.listByTraceid(tid, 8000), B.tid);
  out.listMs = Date.now() - tList;
  out.listed = (listed || []).map((p) => ({ pub: p.pub, sid: p.sid }));
  const tConn = Date.now();
  const rtc = await pa.evaluate(async ({ tid, pub }) => {
    kernel.p2p.opts.iceServers = [];
    const peer = await kernel.p2p.connectTidPub(tid, pub, 20000);
    return peer ? {
      via: peer._via, authed: !!peer.authed, sid: peer.sid,
      ice: peer.pc && peer.pc.iceConnectionState, conn: peer.pc && peer.pc.connectionState,
    } : null;
  }, { tid: B.tid, pub: B.pub });
  out.rtcMs = Date.now() - tConn;
  out.rtc = rtc;
  const tChat = Date.now();
  const chat = await pa.evaluate(async ({ tid, pub, mine }) => {
    const path = ["profile", mine.tid, mine.pub, "to", tid, pub];
    return kernel.post(path, "hello from A", { pub, tid });
  }, { tid: B.tid, pub: B.pub, mine: { tid: A.tid, pub: A.pub } });
  out.chat = chat;
  out.chatMs = Date.now() - tChat;
  const seen = await pb.evaluate(async ({ path, id }) => {
    const t0 = Date.now();
    for (;;) {
      const msg = await kernel.db.resolveJSON([...path, id]).catch(() => null);
      if (msg && msg.text) return { text: msg.text, waitMs: Date.now() - t0 };
      if (Date.now() - t0 > 8000) return null;
      await new Promise((r) => setTimeout(r, 100));
    }
  }, { path: ["profile", A.tid, A.pub, "to", B.tid, B.pub], id: chat && chat.msgId });
  out.seen = seen;

  const tBr = Date.now();
  const bridge = await pa.evaluate(async ({ tid, pub }) => {
    const Real = window.RTCPeerConnection;
    window.RTCPeerConnection = function () { throw new Error("rtc disabled for bridge proof"); };
    const p2p = kernel.p2p;
    for (const p of [...p2p.peers.values()]) { try { p2p._drop(p); } catch {} }
    p2p.byPub.clear();
    const peer = await p2p.connectTidPub(tid, pub, 20000);
    window.RTCPeerConnection = Real;
    return peer ? { via: peer._via, authed: !!peer.authed, reach: peer.reach } : null;
  }, { tid: B.tid, pub: B.pub });
  out.bridgeMs = Date.now() - tBr;
  out.bridge = bridge;
  const chat2 = await pa.evaluate(async ({ tid, pub, mine }) => {
    const path = ["profile", mine.tid, mine.pub, "to", tid, pub];
    return kernel.post(path, "hello over bridge", { pub, tid });
  }, { tid: B.tid, pub: B.pub, mine: { tid: A.tid, pub: A.pub } });
  const seen2 = await pb.evaluate(async ({ path, id }) => {
    const t0 = Date.now();
    for (;;) {
      const msg = await kernel.db.resolveJSON([...path, id]).catch(() => null);
      if (msg && msg.text) return { text: msg.text, waitMs: Date.now() - t0 };
      if (Date.now() - t0 > 8000) return null;
      await new Promise((r) => setTimeout(r, 100));
    }
  }, { path: ["profile", A.tid, A.pub, "to", B.tid, B.pub], id: chat2 && chat2.msgId });
  out.bridgeChat = chat2;
  out.bridgeSeen = seen2;
  console.log(JSON.stringify(out, null, 2));
  const ok = A.logged && B.logged && out.listed.some((p) => p.pub === B.pub)
    && rtc && rtc.authed && rtc.via === "rtc"
    && chat && chat.delivered && seen && seen.text === "hello from A"
    && bridge && bridge.authed && bridge.via === "bridge"
    && chat2 && chat2.delivered && seen2 && seen2.text === "hello over bridge";
  process.exitCode = ok ? 0 : 2;
} finally {
  await browser.close();
  server.close();
}
