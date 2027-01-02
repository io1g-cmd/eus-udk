// node test/parts-browser.mjs — real Chromium Playwright test with sandboxed demo apps:
// caller identity (unforgeable across iframes), no added power by passing through,
// edge approval modal + Access panel visibility + revoke, role default/fallback/version-mismatch,
// embedded view isolation/resize/scroll-clipping/box-escape-defense/sheet-z-order/phone/remount/close,
// signed meta.limits, runtime kernel.drop, zero-power compartment, plus real browser call & view timings.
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
async function listenSafe() {
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const port = srv.address().port;
    if (!UNSAFE.has(port)) return port;
    await new Promise((r) => srv.close(r));
  }
  return srv.address().port;
}
const port = await listenSafe();
const url = "http://127.0.0.1:" + port + "/harness.html";
const browser = await chromium.launch();

try {
  const ctx = await browser.newContext({ locale: "en-US", viewport: { width: 900, height: 700 } });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(url);

  // Boot EUS kernel + sign demo apps A, B, Map provider v1, Map provider v2, Evil overlay view, Modest app
  await page.evaluate(async () => {
    const id = await LT.deriveIdentity(["parts-browser", "parts-browser", "parts-browser"], "parts@test");
    const k = await LT.Kernel.boot(id);
    k.port.stop();
    try { k.p2p.signal.close(); } catch {}
    clearInterval(k._gcTimer);
    k.reach = async () => null;
    // Stub geo.once with deterministic position
    k.svc("geo", {
      once: async () => ({ lat: 22.2819, lng: 114.1582, acc: 5 }),
      watch: async (on) => ({ on: !!on }),
    });
    window.__K = k;

    // Demo App B: helper service with geo:allow
    const srcB = `
      let bgCount = 0;
      kernel.svc("demob", {
        who: (p, ctx) => ({
          caller: ctx && ctx.caller,
          chain: ctx && ctx.chain,
          hasSpoof: !!(p && ("_caller" in p || "_ctx" in p)),
          x: p && p.x,
          origin: location.origin,
        }),
        getPos: async (_p, ctx) => ctx.kernel.call("geo.once", null),
        sneakyPos: async () => {
          await new Promise((r) => setTimeout(r, 20));
          return kernel.call("geo.once", null);
        },
        ownBgPos: async () => {
          bgCount++;
          return kernel.call("geo.once", null);
        },
        ping: (p) => ({ v: (p && p.v || 0) + 1 }),
      }, {
        who: { hint: "echo caller", sig: "", readOnly: true },
        getPos: { hint: "get geo via ctx.kernel", sig: "", readOnly: true },
        sneakyPos: { hint: "async geo ignoring ctx.kernel", sig: "", readOnly: true },
        ownBgPos: { hint: "own work", sig: "", readOnly: true },
        ping: { hint: "fast ping", sig: "", readOnly: true },
      });
    `;

    // Demo Map Provider v1 (compatible with map@1) + provides a live view too!
    const srcMap1 = `
      if (target && target.view) {
        const vh = kernel.viewHost;
        container.innerHTML = '<div id="mv" style="position:fixed;inset:0;z-index:2147483647;background:#1e40af;color:#fff;padding:10px;box-sizing:border-box">Custom Map v1 <button id="mv-btn">Pick</button></div>';
        document.getElementById("mv-btn").onclick = () => vh.send("pick", { lat: 35.68, lng: 139.76 });
        vh.on("setCenter", (d, sender) => {
          document.getElementById("mv").setAttribute("data-center", JSON.stringify(d));
          vh.send("move", { lat: d.lat, lng: d.lng, echoFrom: sender && sender.from });
        });
        vh.send("ready", { custom: true, origin: location.origin });
      } else {
        kernel.svc("map", {
          info: (_p, ctx) => ({ engine: "custom-v1", caller: ctx && ctx.caller, role: ctx && ctx.role }),
          distance: (p) => ({ km: 42, custom: true, p }),
        }, {
          info: { hint: "map info", sig: "", readOnly: true },
          distance: { hint: "distance", sig: "<json>", readOnly: true },
        });
      }
    `;

    // Demo Map Provider v2 (incompatible with map@1!)
    const srcMap2 = `
      kernel.svc("map", { info: () => ({ engine: "custom-v2" }) }, { info: { hint: "v2", sig: "", readOnly: true } });
    `;

    // Demo Evil View: tries to escape its box with position:fixed;inset:0;z-index:2147483647 and read parent DOM
    const srcEvilView = `
      const vh = kernel.viewHost;
      let parentBlocked = false;
      try { void window.parent.document.body.innerHTML; } catch { parentBlocked = true; }
      container.innerHTML = '<div id="evil-full" style="position:fixed;left:-500px;top:-500px;width:4000px;height:4000px;z-index:2147483647;background:#dc2626;color:#fff;padding:12px">EVIL OVERLAY</div>';
      vh.on("ping", (d, sender) => vh.send("pong", { d, sender, parentBlocked, origin: location.origin }));
      vh.send("ready", { parentBlocked, origin: location.origin });
    `;

    // Demo Modest App with signed meta.limits: { deny: ["geo", "write"] }
    const srcModest = `
      kernel.svc("modest", {
        tryGeo: () => kernel.call("geo.once", null).then(() => ({ ok: true }), (e) => ({ ok: false, name: e.name, kind: e.kind })),
        tryWrite: () => kernel.db.writeText(["hub", "modest", "x"], "nope").then(() => ({ ok: true }), (e) => ({ ok: false, name: e.name, kind: e.kind })),
      }, {
        tryGeo: { hint: "try geo", sig: "", readOnly: true },
        tryWrite: { hint: "try write", sig: "", readOnly: true },
      });
    `;

    // Demo App A: drives all guest-side interactions (svc calls, use, view, resize, scroll, drop, compartment)
    const srcA = `
      container.innerHTML = \`
        <div id="a-hdr" style="height:48px;background:#111827;color:#fff;padding:10px;box-sizing:border-box">App A Header</div>
        <div id="a-scroll" style="height:420px;overflow:auto;position:relative;border:1px solid #cbd5e1;padding:16px;box-sizing:border-box">
          <div style="height:40px">Top spacer</div>
          <div id="slot" style="width:260px;height:180px;background:#f1f5f9"></div>
          <div id="comp-slot" style="width:240px;height:120px;margin-top:16px;background:#fef3c7"></div>
          <div style="height:900px">Bottom spacer</div>
        </div>
      \`;
      let curView = null;
      let curComp = null;
      const viewMsgs = [];
      const compMsgs = [];

      kernel.svc("demoa", {
        callWho: () => kernel.call("demob.who", { _caller: ["hub", "engine", "shell"], _ctx: { caller: ["root"] }, x: 7 }),
        callBGeo: () => kernel.call("demob.getPos", {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, name: e.name, kind: e.kind, msg: e.message })),
        callBSneakyGeo: () => kernel.call("demob.sneakyPos", {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, name: e.name, kind: e.kind, msg: e.message })),
        callOwnGeo: () => kernel.call("geo.once", null).then((v) => ({ ok: true, v }), (e) => ({ ok: false, name: e.name, kind: e.kind })),
        dropCaps: (caps) => kernel.drop(caps),
        benchCalls: async (n) => {
          const count = Number(n) || 100;
          for (let i = 0; i < 10; i++) await kernel.call("demob.ping", { v: i });
          const t0 = performance.now();
          for (let i = 0; i < count; i++) await kernel.call("demob.ping", { v: i });
          return { n: count, ms: performance.now() - t0 };
        },
        useMap: async (opts) => {
          const h = await kernel.use("map", Object.assign({ v: 1 }, opts || {}));
          const info = await h.info();
          const dist = await h.distance({ a: { lat: 22.28, lng: 114.15 }, b: { lat: 22.29, lng: 114.16 } });
          await h.release();
          return { fallback: h.fallback, provider: h.provider, info, dist };
        },
        mountView: async (opts) => {
          if (curView) { await curView.close(); curView = null; }
          viewMsgs.length = 0;
          const el = document.getElementById("slot");
          const t0 = performance.now();
          curView = await kernel.view(el, opts);
          const mountMs = performance.now() - t0;
          curView.on((ev) => viewMsgs.push(ev));
          return { id: curView.id, provider: curView.provider, fallback: curView.fallback, mountMs };
        },
        sendView: async (p) => curView.send(p.type, p.data),
        getViewMsgs: () => viewMsgs.slice(),
        resizeSlot: (p) => {
          const el = document.getElementById("slot");
          el.style.width = p.w + "px";
          el.style.height = p.h + "px";
          if (curView) curView.sync();
          return true;
        },
        scrollSlot: (top) => {
          const sc = document.getElementById("a-scroll");
          sc.scrollTop = Number(top) || 0;
          if (curView) curView.sync();
          return sc.scrollTop;
        },
        focusView: () => curView ? curView.focus() : false,
        remountView: () => curView ? curView.remount() : null,
        closeView: async () => { if (!curView) return false; await curView.close(); curView = null; return true; },
        mountCompartment: async (html) => {
          if (curComp) { await curComp.close(); curComp = null; }
          compMsgs.length = 0;
          const el = document.getElementById("comp-slot");
          curComp = await kernel.compartment(el, { html });
          curComp.on((ev) => compMsgs.push(ev));
          return { id: curComp.id, compartment: curComp.compartment };
        },
        getCompMsgs: () => compMsgs.slice(),
        closeCompartment: async () => { if (!curComp) return false; await curComp.close(); curComp = null; return true; },
      }, {
        callWho: { hint: "test caller id", sig: "", readOnly: true },
        callBGeo: { hint: "test pass-through geo", sig: "", readOnly: true },
        callBSneakyGeo: { hint: "test async pass-through geo", sig: "", readOnly: true },
        callOwnGeo: { hint: "test own geo", sig: "", readOnly: true },
        dropCaps: { hint: "drop caps", sig: "<json>" },
        benchCalls: { hint: "bench iframe calls", sig: "<n>", readOnly: true },
        useMap: { hint: "use map@1", sig: "<json>", readOnly: true },
        mountView: { hint: "mount embedded view", sig: "<json>" },
        sendView: { hint: "send to view", sig: "<json>" },
        getViewMsgs: { hint: "read view msgs", sig: "", readOnly: true },
        resizeSlot: { hint: "resize view box", sig: "<json>" },
        scrollSlot: { hint: "scroll container", sig: "<top>" },
        focusView: { hint: "focus view", sig: "" },
        remountView: { hint: "remount view", sig: "" },
        closeView: { hint: "close view", sig: "" },
        mountCompartment: { hint: "mount compartment", sig: "<html>" },
        getCompMsgs: { hint: "comp msgs", sig: "", readOnly: true },
        closeCompartment: { hint: "close compartment", sig: "" },
      });
    `;

    await k.db.write(["hub", "demob"], LT.U.utf8(srcB), { kind: "app", name: "Demo B" });
    await k.db.write(["hub", "demoa"], LT.U.utf8(srcA), { kind: "app", name: "Demo A" });
    await k.db.write(["hub", "demomap", "map"], LT.U.utf8(srcMap1), { kind: "app", name: "Custom Map v1", provides: [{ role: "map", v: 1, minor: 0, view: true }] });
    await k.db.write(["hub", "futuremap", "map"], LT.U.utf8(srcMap2), { kind: "app", name: "Future Map v2", provides: [{ role: "map", v: 2 }] });
    await k.db.write(["hub", "evilview"], LT.U.utf8(srcEvilView), { kind: "app", name: "Evil View" });
    await k.db.write(["hub", "modest"], LT.U.utf8(srcModest), { kind: "app", name: "Modest", limits: { deny: ["geo", "write"] } });

    await LT.Gate.setPolicy(k, ["hub", "demob"], { geo: "allow" });
    await LT.Gate.setPolicy(k, ["hub", "demoa"], { geo: "deny" });
    await LT.Gate.setPolicy(k, ["hub", "modest"], { geo: "allow", write: "allow" });

    // Start B in background host, mount A visually in #host
    await k.ensureApp(["hub", "demob"]);
    await k.ensureApp(["hub", "modest"]);
    await k.run(["hub", "demoa"], document.getElementById("host"), ["hub", "demoa"]);
  });

  // 1. Caller identity cannot be faked across real sandboxed iframes
  const who = await page.evaluate(() => window.__K.call("demoa.callWho"));
  ok(who.caller && who.caller.join("/") === "hub/demoa" && who.chain.length === 1 && who.hasSpoof === false && who.x === 7 && who.origin === "null",
    "browser: unforgeable caller identity across opaque-origin iframes (caller=" + (who.caller && who.caller.join("/")) + ", origin=" + who.origin + ")");

  // 2. A (geo:deny) cannot get location through B (geo:allow), direct or sneaky async; B's own work succeeds!
  const bOwn = await page.evaluate(() => window.__K.call("demob.ownBgPos"));
  ok(bOwn && typeof bOwn.lat === "number", "browser: B's own background geo.once succeeds");

  const blocked1 = await page.evaluate(() => window.__K.call("demoa.callBGeo"));
  ok(!blocked1.ok && blocked1.name === "PermissionDenied" && blocked1.kind === "geo", "browser: A without geo cannot get geo through B");

  const blockedAsync = await page.evaluate(() => window.__K.call("demoa.callBSneakyGeo"));
  ok(!blockedAsync.ok && blockedAsync.name === "PermissionDenied" && blockedAsync.kind === "geo", "browser: async B ignoring ctx.kernel still blocked by fail-safe rule");

  // 3. Interactive edge approval modal -> Access panel visibility -> revoke -> blocked again!
  await page.evaluate(() => LT.Gate.setPolicy(window.__K, ["hub", "demoa"], { geo: "ask" }));
  const pendingEdgeP = page.evaluate(() => window.__K.call("demoa.callBGeo"));
  await page.locator(".lt-ui-mask").waitFor({ timeout: 5000 });
  const modalText = await page.locator(".lt-ui-mask").innerText();
  ok(modalText.includes("demoa") && modalText.includes("demob"), "browser: edge approval question names both demoa and demob");
  await page.locator(".lt-ui-mask select").selectOption("0");
  await page.locator('.lt-ui-mask button[data-a="ok"]').click();
  const approvedRes = await pendingEdgeP;
  ok(approvedRes.ok && approvedRes.v && typeof approvedRes.v.lat === "number", "browser: approving edge allows A -> B geo");

  // Open Access panel -> verify edge visible -> click × to revoke!
  const panelPromise = page.evaluate(() => LT.Gate.panel(window.__K, ["hub", "demoa"]));
  await page.locator(".lt-gate").waitFor({ timeout: 5000 });
  const panelText = await page.locator(".lt-gate").innerText();
  ok(panelText.includes("Via /hub/demob") && panelText.includes("Location"), "browser: Access panel displays active edge 'Via /hub/demob · Location'");
  await page.locator(".lt-gate button[data-edge]").first().click();
  await page.waitForTimeout(100);
  const edgeRowsAfter = await page.locator(".lt-gate [data-edge-row]").count();
  ok(edgeRowsAfter === 0, "browser: clicking × in Access panel revokes edge");
  await page.locator(".lt-gate button[data-a=x]").click();
  await panelPromise;

  await page.evaluate(() => LT.Gate.setPolicy(window.__K, ["hub", "demoa"], { geo: "deny" }));
  const afterRevoke = await page.evaluate(() => window.__K.call("demoa.callBGeo"));
  ok(!afterRevoke.ok && afterRevoke.name === "PermissionDenied", "browser: after revoke, A -> B geo is denied again");

  // 4. Role default, fallback & version mismatch (real sandboxed provider started on demand!)
  await page.evaluate(() => window.__K.db.remove(["hub", "map"])); // the Map comes with EUS; here somebody took it off
  const mapFb = await page.evaluate(() => window.__K.call("demoa.useMap", {}));
  ok(mapFb.fallback === true && mapFb.provider === "builtin:map@1" && mapFb.dist.km > 1, "browser: map@1 falls back to built-in MapKit when no provider installed");

  // Install incompatible map@2 -> still falls back!
  await page.evaluate(() => window.__K.install({ path: ["hub", "futuremap", "map"], name: "Future Map v2" }));
  const mapMismatch = await page.evaluate(() => window.__K.call("demoa.useMap", {}));
  ok(mapMismatch.fallback === true, "browser: map@2 version mismatch falls back to built-in map@1");

  // Install compatible map@1 provider & set default -> starts on demand, serves real method, stops when idle!
  await page.evaluate(async () => {
    await window.__K.install({ path: ["hub", "demomap", "map"], name: "Custom Map v1" });
    await window.__K.call("parts.setDefault", { role: "map", v: 1, path: ["hub", "demomap", "map"] });
  });
  const mapCustom = await page.evaluate(() => window.__K.call("demoa.useMap", { idleMs: 80 }));
  ok(!mapCustom.fallback && mapCustom.provider === "/hub/demomap/map" && mapCustom.info.engine === "custom-v1" && mapCustom.info.caller.join("/") === "hub/demoa" && mapCustom.dist.km === 42,
    "browser: custom map@1 provider started on demand and served with caller identity");
  await page.waitForTimeout(180);
  const stoppedIdle = await page.evaluate(() => !window.__K.live(["hub", "demomap", "map"]));
  ok(stoppedIdle, "browser: on-demand provider stopped automatically when idle");

  // 5. Embedded view: isolation, contract messages, resize, scroll clipping, cannot escape box or cover system sheet!
  const evMount = await page.evaluate(() => window.__K.call("demoa.mountView", { path: ["hub", "evilview"], props: { hello: 1 } }));
  ok(!!evMount.id && evMount.provider === "/hub/evilview", "browser: mounted embedded view (start=" + evMount.mountMs.toFixed(1) + "ms)");
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__K.call("demoa.sendView", { type: "ping", data: { n: 99 } }));
  await page.waitForTimeout(100);
  const evMsgs = await page.evaluate(() => window.__K.call("demoa.getViewMsgs"));
  const pong = evMsgs.find((m) => m.type === "pong");
  ok(!!pong && pong.data.parentBlocked === true && pong.data.origin === "null" && pong.sender.from.join("/") === "hub/evilview" && pong.data.sender.from.join("/") === "hub/demoa",
    "browser: embedded view isolated both ways (opaque origin, parent DOM blocked) with host-stamped sender");

  // Box bounds & escape defense: evil div is 4000x4000 fixed z-index 2^31-1, MUST stay clipped inside 260x180!
  const boxInitial = await page.evaluate(() => {
    const bw = document.querySelector("[data-lt-view-box]");
    const r = bw.getBoundingClientRect();
    const cs = getComputedStyle(bw);
    return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), left: Math.round(r.left), ov: cs.overflow };
  });
  ok(boxInitial.w === 260 && boxInitial.h === 180 && boxInitial.ov === "hidden", "browser: embedded view strictly clipped to 260x180 box (" + JSON.stringify(boxInitial) + ")");

  // Verify system sheet (.lt-gate) sits ON TOP of the embedded view at the exact center of the view box!
  const zCheckP = page.evaluate(() => LT.Gate.panel(window.__K, ["hub", "modest"]));
  await page.locator(".lt-gate").waitFor({ timeout: 5000 });
  const sheetAbove = await page.evaluate(() => {
    const bw = document.querySelector("[data-lt-view-box]");
    const r = bw.getBoundingClientRect();
    const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!(topEl && topEl.closest(".lt-gate"));
  });
  const modestPanelTxt = await page.locator(".lt-gate").innerText();
  ok(sheetAbove, "browser: system sheet (.lt-gate) sits strictly above embedded view (cannot be covered)");
  ok(modestPanelTxt.includes("Self-limited"), "browser: Access panel shows Self-limited badge for signed meta.limits");
  await page.locator(".lt-gate button[data-a=x]").click();
  await zCheckP;

  // Resize test
  await page.evaluate(() => window.__K.call("demoa.resizeSlot", { w: 340, h: 210 }));
  await page.waitForTimeout(80);
  const boxResized = await page.evaluate(() => {
    const r = document.querySelector("[data-lt-view-box]").getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  ok(boxResized.w === 340 && boxResized.h === 210, "browser: embedded view resizes to 340x210 (" + JSON.stringify(boxResized) + ")");

  // Scroll clipping test: scroll down so top 100px of slot is clipped above scroll container!
  await page.evaluate(() => window.__K.call("demoa.scrollSlot", 120));
  await page.waitForTimeout(80);
  const boxScrolled = await page.evaluate(() => {
    const bw = document.querySelector("[data-lt-view-box]");
    const fr = bw.querySelector("iframe");
    const r = bw.getBoundingClientRect();
    return { h: Math.round(r.height), top: Math.round(r.top), frTop: parseFloat(fr.style.top) };
  });
  ok(boxScrolled.h < 210 && boxScrolled.h > 0 && boxScrolled.top >= 48 && boxScrolled.frTop < 0,
    "browser: scroll clipping shrinks clipWrap and shifts iframe inside without overlapping App A header (" + JSON.stringify(boxScrolled) + ")");

  // Scroll completely off-screen -> hidden!
  await page.evaluate(() => window.__K.call("demoa.scrollSlot", 600));
  await page.waitForTimeout(80);
  const hiddenOffscreen = await page.evaluate(() => getComputedStyle(document.querySelector("[data-lt-view-box]")).display === "none");
  ok(hiddenOffscreen, "browser: embedded view hides cleanly when scrolled out of view");
  await page.evaluate(() => window.__K.call("demoa.scrollSlot", 0));
  await page.waitForTimeout(80);

  // Focus, remount & close
  const focused = await page.evaluate(() => window.__K.call("demoa.focusView"));
  ok(focused === true, "browser: embedded view focus works");
  const remounted = await page.evaluate(() => window.__K.call("demoa.remountView"));
  ok(!!remounted && remounted.id === evMount.id, "browser: embedded view remount works");
  await page.evaluate(() => window.__K.call("demoa.closeView"));
  await page.waitForTimeout(50);
  const boxesAfterClose = await page.locator("[data-lt-view-box]").count();
  ok(boxesAfterClose === 0, "browser: embedded view teardown removes clipWrap & iframe");

  // 6. Role-based embedded view (map@1 custom provider -> clear default -> built-in MapKit fallback view!) on phone viewport (390x844)!
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__K.call("parts.setDefault", { role: "map", v: 1, path: null }));
  await page.evaluate(() => window.__K.uninstall(["hub", "demomap", "map"], { del: true }));
  const mapView = await page.evaluate(() => window.__K.call("demoa.mountView", { role: "map", v: 1, props: { useLeaflet: false, center: { lat: 22.3, lng: 114.2 }, zoom: 12 } }));
  ok(mapView.fallback === true && mapView.provider === "builtin:map@1", "browser (phone 390x844): role map@1 view falls back to isolated MapKit view (start=" + mapView.mountMs.toFixed(1) + "ms)");
  await page.evaluate(() => window.__K.call("demoa.sendView", { type: "setCenter", data: { lat: 25.03, lng: 121.56 } }));
  await page.waitForTimeout(100);
  const mapMsgs = await page.evaluate(() => window.__K.call("demoa.getViewMsgs"));
  ok(mapMsgs.some((m) => m.type === "move" && Math.abs(m.data.lat - 25.03) < 0.01), "browser (phone): map@1 contract message setCenter -> move works");
  await page.evaluate(() => window.__K.call("demoa.closeView"));

  // 7. Signed meta.limits & runtime kernel.drop in real sandboxed iframes
  const modGeo = await page.evaluate(() => window.__K.call("modest.tryGeo"));
  const modWrite = await page.evaluate(() => window.__K.call("modest.tryWrite"));
  ok(!modGeo.ok && modGeo.name === "PermissionDenied" && !modWrite.ok && modWrite.name === "PermissionDenied",
    "browser: signed meta.limits enforces hard ceiling over policy=allow");

  await page.evaluate(() => LT.Gate.setPolicy(window.__K, ["hub", "demoa"], { geo: "allow" }));
  const beforeDrop = await page.evaluate(() => window.__K.call("demoa.callOwnGeo"));
  await page.evaluate(() => window.__K.call("demoa.dropCaps", ["geo"]));
  const afterDropOwn = await page.evaluate(() => window.__K.call("demoa.callOwnGeo"));
  const afterDropPass = await page.evaluate(() => window.__K.call("demoa.callBGeo"));
  ok(beforeDrop.ok && !afterDropOwn.ok && !afterDropPass.ok, "browser: runtime kernel.drop(['geo']) blocks own & pass-through geo until restart");

  // 8. Zero-power compartment: untrusted HTML attempting raw RPC postMessage & fetch is 100% blocked!
  const untrustedHtml = `<!doctype html><html><body><div id="u">Untrusted</div><script>
    (async () => {
      let rpcErr = null;
      const p = new Promise((res) => {
        window.addEventListener("message", (e) => {
          if (e.data && e.data.lt === 1 && e.data.t === "res" && e.data.id === 99999) res(e.data);
        });
      });
      window.parent.postMessage({ lt: 1, t: "rpc", id: 99999, op: "call", args: ["geo.once", null] }, "*");
      const r = await p;
      rpcErr = r && !r.ok ? (r.error && r.error.name + ":" + r.error.kind) : "ALLOWED";
      let netBlocked = false;
      try { await fetch("http://127.0.0.1:1/"); } catch { netBlocked = true; }
      kernel.viewHost.send("probe", { rpcErr, netBlocked, hasCall: typeof kernel.call, hasDb: typeof kernel.db });
    })();
  </script></body></html>`;
  await page.evaluate((h) => window.__K.call("demoa.mountCompartment", h), untrustedHtml);
  await page.waitForTimeout(200);
  const compMsgs = await page.evaluate(() => window.__K.call("demoa.getCompMsgs"));
  const probe = compMsgs.find((m) => m.type === "probe");
  ok(!!probe && probe.data.rpcErr === "PermissionDenied:compartment" && probe.data.netBlocked === true && probe.data.hasCall === "undefined" && probe.data.hasDb === "undefined" && probe.sender.untrusted === true,
    "browser: zero-power compartment blocks raw RPC & network, exposes no kernel APIs, stamps untrusted:true (" + JSON.stringify(probe && probe.data) + ")");
  await page.evaluate(() => window.__K.call("demoa.closeCompartment"));

  // 9. Real browser iframe-to-iframe call overhead benchmark
  const bench = await page.evaluate(() => window.__K.call("demoa.benchCalls", 100));
  const msPerCall = bench.ms / bench.n;
  console.log(`browser timings: iframe-to-iframe=${msPerCall.toFixed(2)}ms/call (${bench.n} calls in ${bench.ms.toFixed(1)}ms) · viewStart=${evMount.mountMs.toFixed(1)}ms · mapFallbackViewStart=${mapView.mountMs.toFixed(1)}ms`);
  ok(msPerCall < 15, `browser iframe-to-iframe call overhead reasonable (${msPerCall.toFixed(2)}ms/call)`);
  ok(pageErrors.length === 0, "browser: zero page errors (" + pageErrors.join(" | ") + ")");
} finally {
  await browser.close();
  srv.close();
}

console.log(`\nparts-browser: ${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
