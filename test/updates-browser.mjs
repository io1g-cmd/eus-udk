// node test/updates-browser.mjs — real Chromium Playwright test:
// 1. Running sandboxed app at v1 is NOT disturbed when v2 arrives & settles; next open runs v2.
// 2. Broken v3 crashing on boot inside sandboxed iframe automatically rolls back to v2 & opens v2.
// 3. kernel.module('law', { v: 1 }) loads multi-file signed module inside sandboxed guest,
//    cached by hash, running with ONLY the caller's power (gains nothing).
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { createServer } from "http";
import { readFileSync, existsSync, statSync } from "fs";
import { extname, join, dirname } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css" };
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };

const srv = createServer((req, res) => {
  const u = decodeURIComponent(req.url.split("?")[0]);
  if (u === "/harness.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <style>html,body{margin:0;width:100%;height:100%;overflow:hidden;font:14px system-ui}#host{position:relative;width:100%;height:100%;overflow:hidden}</style>
      </head><body><div id="host"></div>
      <script src="sys/seed.js"></script>
      <script src="linetree.js"></script>
      <script src="sys/paths.js"></script>
      <script src="sys/theme.js"></script>
      <script src="sys/lang.js"></script>
      <script src="core/util.js"></script>
      <script src="core/ed25519.js"></script>
      <script src="core/identity.js"></script>
      <script src="core/store.js"></script>
      <script src="core/local.js"></script>
      <script src="core/ledger.js"></script>
      <script src="core/audit.js"></script>
      <script src="core/trust.js"></script>
      <script src="core/carry.js"></script>
      <script src="core/seal.js"></script>
      <script src="core/pathdb.js"></script>
      <script src="core/node.js"></script>
      <script src="core/wire.js"></script>
      <script src="core/boot.js"></script>
      <script src="core/ui.js"></script>
      <script src="core/camera.js"></script>
      <script src="core/sign.js"></script>
      <script src="vendor/qrcodegen.js"></script>
      <script src="core/qr.js"></script>
      <script src="core/gate.js"></script>
      <script src="core/sandbox.js"></script>
      <script src="core/parts.js"></script>
      <script src="core/mi.js"></script>
      <script src="core/topic.js"></script>
      <script src="core/activity.js"></script>
      <script src="core/pkg.js"></script>
      <script src="core/mapkit.js"></script>
      <script src="core/place.js"></script>
      <script src="core/matter.js"></script>
      <script src="core/round.js"></script>
      <script src="core/layer.js"></script>
      <script src="net/p2p.js"></script>
      <script src="net/greet.js"></script>
      <script src="net/port.js"></script>
      <script src="kernel.js"></script>
      </body></html>`);
  }
  const p = join(root, u.replace(/^\/+/, ""));
  if (!p.startsWith(root) || !existsSync(p) || statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
});
const UNSAFE = new Set([6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080]);
let port = 0;
for (let i = 0; i < 10; i++) {
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  port = srv.address().port;
  if (!UNSAFE.has(port)) break;
  await new Promise((r) => srv.close(r));
}
const url = "http://127.0.0.1:" + port + "/harness.html";
const browser = await chromium.launch();

try {
  const ctx = await browser.newContext({ locale: "en-US", viewport: { width: 900, height: 700 } });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(url);

  await page.evaluate(async () => {
    const boot = async (name) => {
      const id = await LT.deriveIdentity([name, name, name], name + "@test");
      const k = await LT.Kernel.boot(id);
      k.port.stop();
      try { k.p2p.signal.close(); } catch {}
      clearInterval(k._gcTimer);
      k.reach = async () => null;
      return k;
    };
    const me = await boot("ub-me");
    const dev = await boot("ub-dev");
    const fan = await boot("ub-fan");
    await me.call("people.link", [dev.id.traceid, dev.id.pubHex, "friend"]);
    await me.call("people.link", [fan.id.traceid, fan.id.pubHex, "friend"]);
    await me.trust.setPathTags(["hub"], ["E:0:L:O:friend"]);
    me.svc("geo", { once: async () => ({ lat: 22.3, lng: 114.2 }), watch: async () => ({ on: false }) });

    let fakeNow = 50_000_000;
    window.__advance = (ms) => { fakeNow += ms; };
    LT.Pkg._setClock(me, () => fakeNow);
    LT.Pkg._setConfig(me, { settleMs: 1000, maxCoalesceMs: 2000, idleSwapMs: 5000, maxVetoMs: 20000 });
    window.__notices = [];
    LT.ui.alert = async (m) => { window.__notices.push(String(m)); };

    window.__pub = async (path, text, meta) => {
      const cl = await dev.db.write(path, LT.U.utf8(text), meta);
      if (cl.meta) { const mb = await dev.blobs.get(cl.meta); if (mb) { await fan.blobs.put(mb); await me.blobs.put(mb); } }
      const bb = await dev.blobs.get(cl.hash); if (bb) { await fan.blobs.put(bb); await me.blobs.put(bb); }
      const end = await fan.db.endorse(path, cl.hash, cl.meta || "");
      await me.ledger.merge(Object.assign({ path: path.join("\n") }, cl));
      await me.ledger.merge(Object.assign({ path: path.join("\n") }, end));
      return cl;
    };

    // Shared multi-file module /hub/lawmod (Part A inside real sandboxed iframe)
    await me.db.writeJSON(["hub", "contract", "law", "v1"], {
      v: "eus.contract/1", role: "law", major: 1, minor: 0,
      methods: ["evalRule", "tryGeo"], events: [], view: { in: [], out: [] },
    }, { kind: "contract", name: "law@1" });
    await me.db.write(["hub", "lawmod", "helper"], LT.U.utf8(`exports.k = 7;`), { kind: "module" });
    await me.db.write(["hub", "lawmod"], LT.U.utf8(`
      const { k } = require("./helper");
      exports.evalRule = (x) => x * 2 + k;
      exports.tryGeo = () => kernel.call("geo.once", null).then(() => ({ ok: true }), (e) => ({ ok: false, name: e.name, kind: e.kind }));
    `), { kind: "module", name: "Law", version: "1.0", provides: [{ role: "law", v: 1 }], need: ["helper"] });
    await me.install({ path: ["hub", "lawmod"], name: "Law" });

    // Live app v1
    const srcV1 = `
      let count = 42;
      container.innerHTML = '<div id="ver">v1</div><div id="cnt">42</div>';
      kernel.svc("liveapp", {
        state: () => ({ ver: "v1", count }),
        bump: () => { count++; document.getElementById("cnt").textContent = String(count); return count; },
        testMod: async () => {
          const m1 = await kernel.module("law", { v: 1 });
          const m2 = await kernel.module("law", { v: 1 });
          const geoRes = await m1.tryGeo();
          return { ans: m1.evalRule(10), sameRef: m1 === m2, geoRes };
        },
      }, {
        state: { hint: "state", sig: "", readOnly: true },
        bump: { hint: "bump", sig: "" },
        testMod: { hint: "test module", sig: "", readOnly: true },
      });
    `;
    const c1 = await window.__pub(["hub", "liveapp"], srcV1, { kind: "app", name: "LiveApp", version: "1.0.0" });
    await me.install({ path: ["hub", "liveapp"], name: "LiveApp" });
    await LT.Gate.setPolicy(me, ["hub", "liveapp"], { geo: "deny" });
    window.__K = me;
    window.__c1 = c1;

    await me.run(["hub", "liveapp"], document.getElementById("host"), ["hub", "liveapp"]);
  });

  // 1. Test shared module running inside real sandboxed iframe (multi-file, cached by hash, gains zero extra power!)
  const modRes = await page.evaluate(() => window.__K.call("liveapp.testMod"));
  ok(modRes.ans === 27 && modRes.sameRef === true && !modRes.geoRes.ok && modRes.geoRes.name === "PermissionDenied" && modRes.geoRes.kind === "geo",
    "browser: kernel.module('law', {v:1}) runs multi-file inside sandbox, cached by hash, gains zero extra power (" + JSON.stringify(modRes) + ")");

  // Bump live v1 counter to 43 before v2 arrives
  await page.evaluate(() => window.__K.call("liveapp.bump"));

  // 2. Publish v2 while v1 is running -> settle -> v1 MUST NOT be disturbed!
  const v2Status = await page.evaluate(async () => {
    const srcV2 = `
      container.innerHTML = '<div id="ver">v2</div>';
      kernel.svc("liveapp", {
        state: () => ({ ver: "v2", count: 0 }),
      }, { state: { hint: "state", sig: "", readOnly: true } });
    `;
    window.__c2 = await window.__pub(["hub", "liveapp"], srcV2, { kind: "app", name: "LiveApp", version: "2.0.0", base: window.__c1.hash });
    await window.__K.call("pkg.updates", { path: ["hub", "liveapp"] });
    window.__advance(2000);
    const [u] = await window.__K.call("pkg.updates", { path: ["hub", "liveapp"] });
    const lc = await window.__K.call("pkg.launchCheck", { path: ["hub", "liveapp"] });
    const live = await window.__K.call("liveapp.state");
    return { u, lc, live };
  });
  ok(v2Status.u.state === "ready" && v2Status.live.ver === "v1" && v2Status.live.count === 43,
    "browser: running v1 app is NOT disturbed while v2 is ready (live=" + JSON.stringify(v2Status.live) + ")");
  ok(v2Status.lc.outdated === true && v2Status.lc.canRunOld === true, "browser: pkg.launchCheck reports outdated & canRunOld");

  // 3. Close v1 -> next open automatically runs v2!
  const nextOpen = await page.evaluate(async () => {
    const host = document.getElementById("host");
    window.__K.unmount(host);
    await new Promise((r) => setTimeout(r, 80));
    await window.__K.run(["hub", "liveapp"], host, ["hub", "liveapp"]);
    return window.__K.call("liveapp.state");
  });
  ok(nextOpen.ver === "v2", "browser: closing v1 commits v2 atomically and next open runs v2 (got " + nextOpen.ver + ")");

  // 4. Broken v3 crashes on boot in real Chromium iframe -> automatic rollback to v2 & opens v2!
  const rbOpen = await page.evaluate(async () => {
    const host = document.getElementById("host");
    window.__K.unmount(host);
    await new Promise((r) => setTimeout(r, 50));
    const srcV3Bad = `throw new Error("v3 broken boot");`;
    window.__c3 = await window.__pub(["hub", "liveapp"], srcV3Bad, { kind: "app", name: "LiveApp", version: "3.0.0", base: window.__c2.hash });
    await window.__K.call("pkg.updates", { path: ["hub", "liveapp"] });
    window.__advance(2000);
    await window.__K.call("pkg.updates", { path: ["hub", "liveapp"] });
    // Now open app: v3 fails to boot -> kernel.run catches & rolls back to v2 automatically!
    await window.__K.run(["hub", "liveapp"], host, ["hub", "liveapp"]);
    const live = await window.__K.call("liveapp.state");
    const [u] = await window.__K.call("pkg.updates", { path: ["hub", "liveapp"] });
    return { live, u, notices: window.__notices.slice() };
  });
  const rbNotices = rbOpen.notices.filter((m) => /failed to start/.test(m));
  ok(rbOpen.live.ver === "v2" && rbOpen.u.state === "rollback" && rbOpen.u.bad && rbOpen.u.bad.hash === (await page.evaluate(() => window.__c3.hash)) && rbNotices.length === 1,
    "browser: broken v3 rolls back automatically to working v2, remembers bad hash, notifies once (" + JSON.stringify({ ver: rbOpen.live.ver, state: rbOpen.u.state, rbNotices: rbNotices.length }) + ")");

  ok(pageErrors.length === 0, "browser: zero uncaught page errors (" + pageErrors.join(" | ") + ")");
} finally {
  await browser.close();
  srv.close();
}

console.log(`\nupdates-browser: ${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
