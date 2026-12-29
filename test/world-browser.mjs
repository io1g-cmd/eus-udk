// node test/world-browser.mjs — real-browser Playwright phone + desk E2E test:
// Serves real index.html, boots real LT.Kernel + matter + round + bond + ConSense,
// raises matters from 3 invented programs, answers single by tap & pile by holding,
// checks bulk answer on asking program's side via matter.answers, verifies way preview
// numbers equal what happens after saving (with program-signed labels), opens & settles
// a Round table and verifies seat status (`counted` / `claimed`) visible in UI,
// saves screenshots to os.tmpdir()/world-shots (phone + desk), with zero page errors.
import { readFileSync, existsSync, statSync, mkdirSync } from "fs";
import { createServer } from "http";
import { dirname, join, extname } from "path";
import { tmpdir } from "os";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shotDir = join(tmpdir(), "world-shots");
mkdirSync(shotDir, { recursive: true });
const shots = [];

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

async function snap(page, name) {
  const p = join(shotDir, name + ".png");
  await page.screenshot({ path: p });
  shots.push(p);
  return p;
}

async function waitUntil(page, asyncFn, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await page.evaluate(asyncFn)) return;
    await page.waitForTimeout(30);
  }
  throw new Error("waitUntil timed out");
}

let page;
const pageErrors = [];
try {
  page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "en-US" });
  page.on("pageerror", (e) => pageErrors.push((e.stack || e.message || String(e)).slice(0, 400)));

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!(window.LT && LT.Kernel && LT.Matter && LT.Round && LT.Bond), { timeout: 15000 });
  ok(true, "real index.html loaded LT.Kernel, LT.Matter, LT.Round, LT.Bond");

  const bootInfo = await page.evaluate(async () => {
    const idMe = await LT.deriveIdentity(["world-e2e-me", "p1", "p2"], "me@eus");
    const idPeer = await LT.deriveIdentity(["world-e2e-peer", "q1", "q2"], "peer@eus");
    const idChild = await LT.deriveIdentity(["world-e2e-child", "c1", "c2"], "ward@eus");
    const kMe = await LT.Kernel.boot(idMe);
    const kPeer = await LT.Kernel.boot(idPeer);
    const kChild = await LT.Kernel.boot(idChild);
    for (const k of [kMe, kPeer, kChild]) {
      k.port.stop();
      try { k.p2p.signal.close(); } catch {}
      clearInterval(k._gcTimer);
      k.reach = async () => null;
    }
    await kMe.call("people.link", [idPeer.traceid, idPeer.pubHex, "friend"]);
    await kPeer.call("people.link", [idMe.traceid, idMe.pubHex, "friend"]);

    async function carry(from, to, prefix) {
      const list = [];
      await from.ledger.each(prefix, async (c) => {
        const b = c.hash ? await from.blobs.get(c.hash) : null;
        list.push({ c, b: b ? Array.from(b) : null });
      });
      const wire = JSON.parse(JSON.stringify(list));
      for (const { c, b } of wire) {
        if (b) await to.blobs.put(new Uint8Array(b));
        await to.ledger.merge(c);
      }
    }

    // 1) single matter from lamp (tap to answer)
    await kPeer.call("matter.raise", [{
      kind: "lamp.dim",
      text: "Porch lamp at 90% after sunset",
      facts: [{ k: "brightness", v: 90, t: "num", u: "%", was: 40 }],
      acts: [{ id: "dim", label: "Dim to 30%" }, { id: "keep", label: "Keep" }],
      weight: 2,
    }, { at: ["hub", "home", "lamp"] }]);

    // 2) pile of 10 drone matters (bulk answer via hold -> Merkle batch verified on kPeer!)
    for (let i = 1; i <= 10; i++) {
      await kPeer.call("matter.raise", [{
        kind: "drone.drop",
        text: "Drone landing slot #" + i,
        facts: [{ k: "pad", v: "north", t: "text" }, { k: "wind", v: 8, t: "num", u: "kt" }],
        acts: [{ id: "clear", label: "Clear pad" }, { id: "hold", label: "Hold" }],
        weight: 1,
      }, { at: ["hub", "lab", "drone"] }]);
    }

    // 3) 2 bakery matters (so Way preview shows "Now: 2 are answered at once" and saving applies to exact 2!)
    for (let i = 1; i <= 2; i++) {
      await kPeer.call("matter.raise", [{
        kind: "bakery.batch",
        text: "Morning rye loaf batch #" + i,
        facts: [{ k: "loaves", v: 12, t: "num" }],
        acts: [{ id: "bake", label: "Start oven" }, { id: "wait", label: "Wait" }],
        weight: 1,
      }, { at: ["hub", "coop", "bakery"] }]);
    }

    await carry(kPeer, kMe, ["hub"]);

    // Also build a seated parent Round table with 1 `counted` seat + 1 `claimed` seat (to verify seat status in UI!)
    const mSeat = await kMe.call("matter.raise", [{
      kind: "harbour.plan", text: "Open north ferry pier on Sundays?",
      acts: [{ id: "yes", label: "Open" }, { id: "no", label: "Keep closed" }],
    }, { at: ["hub", "harbour"] }]);
    await carry(kMe, kChild, ["hub", "harbour"]);
    const rParent = await kMe.call("round.open", {
      at: ["hub", "harbour"], title: "Harbour Council", agenda: [mSeat.path],
      rule: { pass: "half", by: "realm" },
      seats: [
        { id: "north-ward", at: ["hub", "harbour", "north"], chair: idMe.pubHex, roll: [idMe.pubHex] },
        { id: "south-ward", at: ["hub", "harbour", "south"], chair: idChild.pubHex, roll: [idChild.pubHex] },
      ],
    });
    // Seat 1 (north-ward): kMe holds the ballot -> recomputed -> status = `counted`!
    const rNorth = await kMe.call("round.open", {
      at: ["hub", "harbour", "north"], title: "North Ward", agenda: [mSeat.path],
      who: { pubs: [idMe.pubHex] }, rule: { pass: "half", by: "person" }, up: rParent.path,
    });
    await kMe.call("matter.answer", { paths: [mSeat.path], act: "yes" });
    await kMe.call("round.close", { path: rNorth.path });
    // Seat 2 (south-ward): kChild votes & closes, we carry ONLY its round + .result (NOT its ballot) -> status = `claimed`!
    const rSouth = await kChild.call("round.open", {
      at: ["hub", "harbour", "south"], title: "South Ward", agenda: [mSeat.path],
      who: { pubs: [idChild.pubHex] }, rule: { pass: "half", by: "person" }, up: rParent.path,
    });
    await kChild.call("matter.answer", { paths: [mSeat.path], act: "yes" });
    await kChild.call("round.close", { path: rSouth.path });
    await carry(kChild, kMe, ["hub", "harbour", "south", ".round"]);

    document.body.innerHTML = `<div id="world-host" style="position:fixed;inset:0"></div>`;
    const host = document.getElementById("world-host");
    const src = await kMe.db.resolveText(["hub", "consense"]);
    window.__W = { kMe, kPeer, carry, rParent };
    window.__unmount = new Function("kernel", "container", "LT", "target", src)(kMe, host, LT, null);
    return { ok: !!src, total: (await kMe.call("matter.view", { at: [], state: "open" })).total };
  });
  ok(bootInfo.ok && bootInfo.total === 13, `booted ConSense with 13 open matters from 3 invented programs (total=${bootInfo.total})`);

  await page.waitForSelector(".ca", { timeout: 8000 });
  await snap(page, "phone-now");

  // 1) Tap to answer the single lamp matter
  const lampCard = page.locator(".ca", { hasText: "Porch lamp" });
  await lampCard.locator("button", { hasText: "Dim to 30%" }).click();
  await waitUntil(page, async () => (await window.__W.kMe.call("matter.view", { at: ["hub", "home", "lamp"], state: "open" })).total === 0);
  await lampCard.waitFor({ state: "detached", timeout: 5000 });
  ok(true, "answered single lamp matter by tap");

  // 2) Hold to bulk-answer the 10-item drone pile & verify kPeer sees all 10 via matter.answers()!
  const droneBtn = page.locator(".ca", { hasText: "Drone landing" }).locator("button.many", { hasText: "Clear pad" });
  await droneBtn.scrollIntoViewIfNeeded();
  const box = await droneBtn.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await waitUntil(page, async () => {
    const v = await window.__W.kMe.call("matter.view", { at: ["hub", "lab", "drone"], state: "open" });
    const l = await window.__W.kMe.call("matter.log", { at: ["hub", "lab", "drone"] });
    return v.total === 0 && l.items.some((x) => x.n === 10);
  });
  const peerBulk = await page.evaluate(async () => {
    const { kMe, kPeer, carry } = window.__W;
    await carry(kMe, kPeer, ["hub", "lab", "drone"]);
    const list = await kPeer.call("matter.answers", { at: ["hub", "lab", "drone"] });
    return { n: list.length };
  });
  ok(peerBulk.n === 10, `asking program (drone) verified all 10 bulk answers via matter.answers() (got ${peerBulk.n})`);

  // 3) Way sheet: preview shows exact `Now: 2 are answered at once`; saving applies to exact 2 and next arrival auto-answers!
  await page.locator(".ca", { hasText: "Morning rye loaf" }).locator("button[data-f=way]").click();
  await page.waitForSelector(".cs-sheet [data-try] b", { timeout: 5000 });
  const previewText = await page.locator(".cs-sheet [data-try] b").textContent();
  await snap(page, "phone-way-preview");
  ok(/Now:\s*2\b/.test(previewText || ""), `way preview displays exact immediate count (${previewText})`);
  await page.locator(".cs-sheet button[data-keep]").click();
  await page.locator(".cs-sheet").waitFor({ state: "detached", timeout: 5000 });
  await waitUntil(page, async () => (await window.__W.kMe.call("matter.view", { at: ["hub", "coop", "bakery"], state: "open" })).total === 0);
  const afterWay = await page.evaluate(async () => {
    const { kMe, kPeer, carry } = window.__W;
    const wList = await kMe.call("matter.way", { list: true });
    const mNext = await kPeer.call("matter.raise", [{
      kind: "bakery.batch", text: "Morning rye loaf batch #3",
      facts: [{ k: "loaves", v: 16, t: "num" }],
      acts: [{ id: "bake", label: "Start oven" }, { id: "wait", label: "Wait" }],
    }, { at: ["hub", "coop", "bakery"] }]);
    await carry(kPeer, kMe, ["hub", "coop", "bakery"]);
    await new Promise((r) => setTimeout(r, 120));
    return { way: wList.items[0], next: await kMe.call("matter.get", { path: mNext.path }) };
  });
  ok(afterWay.way && afterWay.way.label === "Start oven" && afterWay.next && afterWay.next.state === "auto" && afterWay.next.mine.act === "bake",
    `saving way answered exact previewed 2, displays signed label 'Start oven', and auto-answered next arrival`);

  // 4) Open Round table screen: verify seated parent round displays `Counted` and `Not yet checked: not counted` (`claimed`)!
  await page.locator("nav.cs-nav button[data-tab=table]").click();
  await page.waitForSelector(".rt-c", { timeout: 5000 });
  await page.locator(".rt-c", { hasText: "Harbour Council" }).click();
  await page.waitForSelector(".rt-hd h1", { timeout: 5000 });
  const seatTexts = await page.locator("aside .ca-li").allTextContents();
  await snap(page, "phone-round-seats");
  ok(seatTexts.some((t) => t.includes("Counted")) && seatTexts.some((t) => t.includes("Not yet checked")),
    `Round table UI renders per-seat status (counted & claimed): ${seatTexts.join(" | ")}`);

  // Settle Harbour Council right from the UI
  await page.locator("button[data-close]").click();
  await waitUntil(page, async () => {
    const r = await window.__W.kMe.call("round.get", { path: window.__W.rParent.path });
    return !!(r && r.state === "done");
  });
  ok(true, "settled Round table minutes from UI");

  // 5) Desk viewport (1280x820) screenshots
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.waitForTimeout(250);
  await snap(page, "desk-round-seats");
  await page.locator("nav.cs-nav button[data-tab=home]").click();
  await page.waitForSelector(".hm", { timeout: 5000 });
  await page.locator("[data-e=st] button[data-k=ways]").click();
  await page.waitForSelector(".hm-a", { timeout: 5000 });
  await snap(page, "desk-now-ways");

  ok(pageErrors.length === 0, `zero page errors across phone + desk (got ${pageErrors.length}: ${pageErrors.join(" | ")})`);
} catch (err) {
  const html = await page.evaluate(() => document.querySelector("#world-host")?.innerText || "").catch(() => "");
  console.error("E2E ERROR:", err && err.message, "HOST TEXT:", html.slice(0, 300), "PAGE ERRORS:", pageErrors);
  throw err;
} finally {
  await browser.close();
  server.close();
}

console.log("screenshots:", shots.join(", "));
console.log(`\nworld-browser: ${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail, shots }));
process.exit(fail ? 1 : 0);
