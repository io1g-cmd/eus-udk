// node test/bond-browser.mjs — real-browser Playwright E2E check:
// Serves real index.html, boots real LT.Kernel + core/bond.js + core/outer.js for two linked
// identities in the browser, performs a real TP send, and renders real ConSense screens
// (substituting a minimal adapter for hub/consense/link.js ONLY when absent on disk).
import { readFileSync, existsSync, statSync } from "fs";
import { createServer } from "http";
import { dirname, join, extname } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hasRealLink = existsSync(join(root, "hub", "consense", "link.js"));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok", n)) : (fail++, console.error("FAIL:", n)); };

const server = createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const full = join(root, rel);
  if (!full.startsWith(root) || !existsSync(full) || statSync(full).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  const body = readFileSync(full);
  // Windows git checkout without symlinks writes OEM symlink hub/glass.js as a one-line path.
  if (rel === "hub/glass.js" && body.length < 200 && /^(?:\/|\.\.\/)/.test(body.toString("utf8").trim())) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("symlink target absent");
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(full)] || "application/octet-stream" });
  res.end(body);
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const browser = await chromium.launch();

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: "en-US" });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push((e.stack || e.message || String(e)).slice(0, 400)));

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!(window.LT && LT.Kernel && LT.Bond && LT.Outer && LT._noble), { timeout: 10000 });
  ok(true, "real index.html loaded LT.Kernel, LT.Bond, LT.Outer, and vendored noble");

  // Boot two real kernels (Alice & Bob) in the browser, link them, open bond, send real TP, and render real ConSense!
  const result = await page.evaluate(async ({ hasRealLink }) => {
    const idA = await LT.deriveIdentity(["browser-alice", "a1", "a2"], "alice@eus");
    const idB = await LT.deriveIdentity(["browser-bob", "b1", "b2"], "bob@eus");
    const kA = await LT.Kernel.boot(idA);
    const kB = await LT.Kernel.boot(idB);
    for (const k of [kA, kB]) {
      k.port.stop();
      try { k.p2p.signal.close(); } catch {}
      clearInterval(k._gcTimer);
      k.reach = async (pub) => {
        const p = k.p2p.byPub.get(String(pub || "").toLowerCase());
        return p && p.authed ? p : null;
      };
    }

    // Sign shipped bond rule word on both browser identities before opening bond
    kA._bondConfirm = async () => true;
    kB._bondConfirm = async () => true;
    await kA.call("bond.word", { sign: true });
    await kB.call("bond.word", { sign: true });

    // Mutually tag as direct person ("friend") and link frame-to-frame
    await kA.call("people.set", [idB.traceid, idB.pubHex, ["friend"]]);
    await kB.call("people.set", [idA.traceid, idA.pubHex, ["friend"]]);
    const bAtA = { pub: idB.pubHex, traceid: idB.traceid, authed: true, send: (h, p) => { const w = JSON.parse(JSON.stringify(h)); setTimeout(() => kB.p2p.onFrame(aAtB, w, p), 0); return true; } };
    const aAtB = { pub: idA.pubHex, traceid: idA.traceid, authed: true, send: (h, p) => { const w = JSON.parse(JSON.stringify(h)); setTimeout(() => kA.p2p.onFrame(bAtA, w, p), 0); return true; } };
    kA.p2p.byPub.set(idB.pubHex, bAtA);
    kB.p2p.byPub.set(idA.pubHex, aAtB);
    kA.p2p.onPeer(bAtA);
    kB.p2p.onPeer(aAtB);

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (fn, ms = 6000) => {
      const end = Date.now() + ms;
      while (!(await fn())) { if (Date.now() > end) return false; await sleep(30); }
      return true;
    };

    const opened = await until(async () => {
      const va = await kA.call("bond.view");
      const vb = await kB.call("bond.view");
      const ba = va.bonds.find((x) => x.pub === idB.pubHex);
      const bb = vb.bonds.find((x) => x.pub === idA.pubHex);
      return ba && bb && ba.n >= 1 && bb.n >= 1;
    });

    // Real direct TP send in browser (at n=1, line = 0.025 TP -> send 0.01 TP = 10_000 µTP)
    const sent = await kA.call("bond.send", { to: idB.pubHex, amt: 10000 });
    await until(async () => {
      const vb = await kB.call("bond.view");
      const bb = vb.bonds.find((x) => x.pub === idA.pubHex);
      return bb && bb.net === -10000 && vb.flows.length >= 1;
    });
    const viewA = await kA.call("bond.view");
    const viewB = await kB.call("bond.view");

    // Real Outer key make + sign in real browser WebCrypto + IndexedDB
    kA._outerConfirm = async () => true; kA._outerShow = async () => {};
    const outerBefore = await kA.call("outer.view");
    const outerMade = await kA.call("outer.make", { kind: "words" });
    const outerSigned = await kA.call("outer.sign", { kind: "words", text: "Hello from real browser EUS" });
    const outerRecovered = await LT.Outer.recoverPersonal("Hello from real browser EUS", outerSigned.sig);

    // If hub/consense/link.js is not on disk yet, seed a minimal read-only stub into kA's signed tree
    // ONLY so the real ConSense launcher + home/people/field/tie/me/setting/guide screens can mount.
    if (!hasRealLink) {
      const stubLink = `return { open: async () => {
        const subs = new Set();
        return {
          on: (f) => { subs.add(f); return () => subs.delete(f); }, close: () => {},
          counts: async () => ({ asks: 0, unread: 0 }),
          people: async () => {
            const v = await kernel.call("bond.view");
            return v.bonds.map((b) => ({ key: b.pub, kind: "dm", pub: b.pub, tid: b.tid, name: b.name, about: "", tags: ["friend"], online: b.state === "live", last: null, unread: 0, pinned: false, muted: false, draft: "" }));
          },
          inbox: async () => ({ requests: [], kin: (await kernel.call("bond.kin")).asks || [] }),
          tags: async () => [{ tag: "friend", label: "Friends", n: 1 }],
          thread: async () => ({ typing: false, readTs: 0, msgs: [] }),
          relation: async () => ({ apps: [], vouchers: [], of: 0 }),
          me: async () => ({ pub: kernel.id.pubHex, tid: kernel.id.traceid, name: "Alice", about: "" }),
          saveMe: async () => {}, draft: async () => {}, typing: () => {}, read: async () => {},
        };
      } };`;
      await kA.db.writeText(["hub", "consense", "link"], stubLink, { kind: "app", name: "link" });
    }

    // Mount real ConSense launcher on the page driven by real kA!
    document.getElementById("gate").style.display = "none";
    const rootEl = document.getElementById("root");
    rootEl.style.display = "block";
    rootEl.innerHTML = "";
    const launcherSrc = await kA.db.resolveText(["hub", "consense"]);
    window.__kA = kA;
    window.__csOff = new Function("kernel", "container", "LT", "target", launcherSrc)(kA, rootEl, LT, null);

    return {
      opened,
      sentOk: !!(sent && sent.ok),
      aNet: viewA.bonds.find((x) => x.pub === idB.pubHex)?.net,
      bNet: viewB.bonds.find((x) => x.pub === idA.pubHex)?.net,
      aFlows: viewA.flows.length,
      bFlows: viewB.flows.length,
      outerBefore: outerBefore && outerBefore.words,
      outerAddr: outerMade && outerMade.address,
      outerRecoveredMatch: outerRecovered === (outerMade && outerMade.address),
    };
  }, { hasRealLink });

  ok(result.opened, "two real browser kernels opened a mutual bond and co-signed day 1");
  ok(result.sentOk && result.aNet === 10000 && result.bNet === -10000 && result.aFlows >= 1 && result.bFlows >= 1,
    `real browser TP send succeeded symmetrically (aNet=${result.aNet}, bNet=${result.bNet})`);
  ok(result.outerBefore === null && /^0x[0-9a-fA-F]{40}$/.test(result.outerAddr || "") && result.outerRecoveredMatch,
    `real browser WebCrypto + IDB outer key make & EIP-191 sign succeeded (${result.outerAddr})`);

  // Now is matters; trust points live on Me → worth.
  await page.locator(".hm, .cs-note, .me").first().waitFor({ timeout: 8000 });
  await page.locator('[data-tab="me"]').click();
  await page.locator(".me-hd").waitFor({ timeout: 8000 });
  await page.locator('[data-r="tp"]').click();
  const worthNote = await page.locator(".cs-note").textContent().catch(() => "");
  const worthUp = await page.locator("[data-e=free]").waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
  ok(worthUp, worthUp ? "ConSense worth opened" : `ConSense worth did not open (${worthNote || "no free number"})`);
  if (worthUp) {
    await page.waitForFunction(() => (document.querySelector("[data-e=free]")?.textContent || "").trim().length > 0, { timeout: 5000 });
    const freeText = await page.locator("[data-e=free]").innerText();
    ok(freeText.trim() === "0.02" || freeText.trim() === "0.01", `ConSense worth rendered real free TP (${freeText.trim()})`);
    const flowRows = await page.locator(".nw-r").count();
    ok(flowRows >= 1, `ConSense worth rendered real flow/gain row (count=${flowRows})`);
  } else {
    ok(false, "ConSense worth rendered real free TP");
    ok(false, "ConSense worth rendered real flow/gain row");
  }

  // Navigate to Me screen and verify outer key + versions + guide render cleanly
  await page.locator('[data-tab="me"]').click();
  await page.locator(".me-hd").waitFor({ timeout: 5000 });
  const hasOuterBtn = await page.locator('[data-r="outer"]').count();
  ok(hasOuterBtn === 1, "ConSense Me shows Outer key entry backed by real core/outer.js");

  // Open Versions screen and verify core/bond.js version pill exists
  await page.locator('[data-r="versions"]').click();
  await page.locator('[data-node="bond"]').waitFor({ timeout: 5000 });
  await page.locator('[data-node="bond"]').click();
  await page.waitForFunction(() => (document.querySelector("[data-el=body]")?.textContent || "").includes("/hub/sys/core/bond.js"), { timeout: 5000 });
  ok(true, "ConSense Versions lists real /hub/sys/core/bond.js ABI builtin");

  ok(pageErrors.length === 0, `zero page errors (${pageErrors.join("; ")})`);
  if (!hasRealLink) console.log("note: hub/consense/link.js absent on disk; used in-test stub for link adapter only");
} finally {
  await browser.close();
  server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, hasRealLink }));
process.exit(fail ? 1 : 0);
