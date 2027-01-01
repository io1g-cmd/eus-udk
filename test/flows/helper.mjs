// test/flows/helper.mjs — shared real-browser, multi-process, real-P2P harness for human flow tests.
// Boots one local EUSS signal server + N separate `scripts/launch.mjs` processes + N Chromium contexts.
// Counts real UI presses, measures wall seconds, and writes screenshots into %TEMP%/eus-flows/<flow>/.
import { spawn } from "child_process";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { request as httpReq } from "http";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";

export const EUS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pwMod = await import(pathToFileURL(join(EUS_ROOT, "tools", "node_modules", "playwright", "index.mjs")).href);
export const chromium = pwMod.chromium;

function httpGet(port, path) {
  return new Promise((res) => {
    const req = httpReq({ host: "127.0.0.1", port, path, headers: { Host: `127.0.0.1:${port}` } }, (r) => {
      let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => res({ status: r.statusCode, body: b }));
    });
    req.on("error", () => res({ status: 0, body: "" }));
    req.end();
  });
}

async function waitPort(port, path = "/", ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await httpGet(port, path)).status === 200) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timeout waiting for 127.0.0.1:${port}${path}`);
}

export async function startRig(flowName, { count = 2, basePort = 18100, sigPort = 13890, packDir = null, gpu = false } = {}) {
  const shotDir = join(tmpdir(), "eus-flows", flowName);
  mkdirSync(shotDir, { recursive: true });
  const dataDirs = [];
  const procs = [];

  const sigProc = spawn(process.execPath, [join(EUS_ROOT, "foundation", "server.js")], {
    cwd: join(EUS_ROOT, "foundation"),
    env: { ...process.env, EUSS_PORT: String(sigPort), EUSS_HOST: "127.0.0.1", NODE_PATH: join(EUS_ROOT, "foundation", "node_modules") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  procs.push(sigProc);
  await waitPort(sigPort, "/health", 15000);
  const sigUrl = `ws://127.0.0.1:${sigPort}`;

  const ports = [];
  for (let i = 0; i < count; i++) {
    const port = basePort + i;
    const dataDir = mkdtempSync(join(tmpdir(), `eus-flow-${flowName}-${i}-`));
    dataDirs.push(dataDir);
    const args = [join(EUS_ROOT, "scripts", "launch.mjs"), "--port", String(port), "--no-open", "--data", dataDir];
    if (packDir) args.push("--pack", packDir);
    const proc = spawn(process.execPath, args, { cwd: EUS_ROOT, stdio: ["ignore", "pipe", "pipe"] });
    procs.push(proc);
    ports.push(port);
  }
  await Promise.all(ports.map((p) => waitPort(p, "/", 20000)));

  const browser = await chromium.launch({
    headless: true,
    args: gpu ? ["--use-gl=angle", "--use-angle=d3d11", "--enable-webgl", "--ignore-gpu-blocklist"] : [],
  });

  const nodes = [];
  for (let i = 0; i < count; i++) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    nodes.push({ idx: i, port: ports[i], url: `http://127.0.0.1:${ports[i]}/`, ctx, page, errors });
  }

  let presses = 0, stepNo = 0;
  const shots = [], snags = [];
  const t0 = performance.now();

  async function shot(page, name) {
    const file = join(shotDir, `${String(++stepNo).padStart(2, "0")}-${name}.png`);
    await page.screenshot({ path: file }).catch(() => {});
    shots.push(file);
    return file;
  }

  async function press(loc, opts) {
    presses++;
    await loc.click(opts);
  }

  async function holdPress(loc, holdMs = 800) {
    presses++;
    const box = await loc.boundingBox();
    if (!box) throw new Error("holdPress target has no boundingBox");
    const page = loc.page();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(holdMs);
    await page.mouse.up();
  }

  /** Sign in through the real 3-question login gate + connect to local EUSS signal. */
  async function signIn(node, { q1, q2, q3, tid }) {
    const { page, url } = node;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForSelector("#q1", { timeout: 20000 });
    await page.fill("#q1", q1);
    await page.fill("#q2", q2);
    await page.fill("#q3", q3);
    await page.fill("#tid", tid);
    presses++;
    await page.click("#go", { timeout: 4000 }).catch(() => {});
    await page.waitForFunction(() => !!window.kernel && !!window.kernel.id && !!document.querySelector("#root > *"), null, { timeout: 45000 });
    await page.waitForTimeout(500);
    // Dismiss optional PIN prompt if shown
    const cancelPin = page.locator("button").filter({ hasText: /^Cancel$/i }).first();
    if (await cancelPin.isVisible().catch(() => false)) {
      presses++;
      await cancelPin.click().catch(() => {});
      await page.waitForTimeout(200);
    }
    // Point to local EUSS signal (test infrastructure, not a user app action)
    const info = await page.evaluate(async (su) => {
      await window.kernel.setConfig({ signalUrl: su, signals: [su] });
      const end = Date.now() + 12000;
      while (Date.now() < end && !window.kernel.p2p._loggedIn) await new Promise((r) => setTimeout(r, 100));
      return { pub: window.kernel.id.pubHex, tid: window.kernel.id.traceid, loggedIn: !!window.kernel.p2p._loggedIn };
    }, sigUrl);
    node.pub = info.pub;
    node.tid = info.tid;
    return info;
  }

  /** Open an app from the real Start menu (#sh-plus -> click row matching regex). */
  async function openFromStart(page, labelRe) {
    await clearMasks(page, null, "before-start");
    await press(page.locator("#sh-plus"));
    await page.waitForSelector("#sh-menu.on", { timeout: 8000 });
    const row = page.locator("#sh-menu-list .row").filter({ hasText: labelRe }).first();
    await row.waitFor({ state: "visible", timeout: 10000 });
    await press(row);
    await page.waitForTimeout(600);
  }

  /** Wait until a sandboxed iframe containing `selector` is ready and return its FrameLocator. */
  async function waitAppFrame(page, selector, timeoutMs = 20000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      for (const f of page.frames()) {
        if (f === page.mainFrame()) continue;
        try {
          if (await f.locator(selector).first().isVisible()) return f;
        } catch {}
      }
      await page.waitForTimeout(150);
    }
    throw new Error(`app frame with "${selector}" not found within ${timeoutMs}ms`);
  }

  async function waitUntil(fn, ms = 20000, step = 150) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { const v = await fn(); if (v) return v; } catch {}
      await new Promise((r) => setTimeout(r, step));
    }
    return null;
  }

  async function clearMasks(page, frame, label = "") {
    let n = 0;
    for (let round = 0; round < 4; round++) {
      let hit = false;
      for (const scope of [page, frame].filter(Boolean)) {
        const mask = scope.locator(".lt-ui-mask");
        if (await mask.isVisible({ timeout: 900 }).catch(() => false)) {
          hit = true; n++;
          const txt = (await mask.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 110);
          if (label) await shot(page, `${label}-mask-${n}`);
          const okB = mask.locator("button").filter({ hasText: /^(Confirm|OK|Yes|Sign|Allow|Send|確定|簽署|允許|送出)$/i }).first();
          if (await okB.isVisible().catch(() => false)) await press(okB);
          else await press(mask.locator("button").last());
          await page.waitForTimeout(350);
          if (txt) snags.push(`Modal (${label || "confirm"} #${n}): ${txt}`);
        }
      }
      if (!hit) break;
    }
    return n;
  }

  /** Meet two users via real ConSense Meet panel (paste card text -> click usual/same) and wait for live P2P. */
  async function meetMutual(A, B, fA, fB) {
    const [cardA, cardB] = await Promise.all([
      A.page.evaluate(async () => (await window.kernel.call("people.card")).text),
      B.page.evaluate(async () => (await window.kernel.call("people.card")).text),
    ]);
    for (const [node, frame, cardText] of [[A, fA, cardB], [B, fB, cardA]]) {
      await press(frame.locator(".cs-nav [data-tab=people]").first());
      await frame.locator("[data-e=plus]").waitFor({ state: "visible", timeout: 10000 });
      await node.page.waitForTimeout(250);
      const directMeet = frame.locator("[data-meet]");
      if (await directMeet.isVisible().catch(() => false)) await press(directMeet);
      else { await press(frame.locator("[data-e=plus]")); await press(frame.locator("[data-d=meet]")); }
      const addrInput = frame.locator(".cs-sheet input, form input[placeholder]").first();
      await addrInput.waitFor({ state: "visible", timeout: 10000 });
      await addrInput.fill(cardText);
      await press(frame.locator(".cs-sheet form button").first());
      const pickBtn = frame.locator("[data-el=hits] button[data-k=same], [data-el=hits] button[data-k=usual]").first();
      await pickBtn.waitFor({ state: "visible", timeout: 15000 });
      await press(pickBtn);
      await node.page.waitForTimeout(500);
    }
    return waitUntil(async () => A.page.evaluate((bp) => {
      const p = window.kernel.p2p.byPub.get(bp);
      return !!(p && p.authed && p.dc && p.dc.readyState === "open");
    }, B.pub), 20000, 200);
  }

  function finish(pass, fail, extra = {}) {
    const seconds = Number(((performance.now() - t0) / 1000).toFixed(1));
    return { flow: flowName, ok: fail === 0, passed: pass, failed: fail, presses, seconds, shotDir, shots, snags, ...extra };
  }

  async function close() {
    await browser.close().catch(() => {});
    for (const p of procs) { try { p.kill(); } catch {} }
    for (const d of dataDirs) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
  }

  return { nodes, sigUrl, shotDir, shots, snags, shot, press, holdPress, signIn, openFromStart, waitAppFrame, waitUntil, clearMasks, meetMutual, finish, close, getPresses: () => presses, addPress: (n = 1) => { presses += n; } };
}
