#!/usr/bin/env node
/** tools/uiinput.mjs — Appearance, theme in app frames, system shortcuts, controller, full screen. SHOTS=dir saves screenshots. */
import { chromium } from "playwright";
import fs from "fs";

const URL = (process.env.LT_HTTP || "http://127.0.0.1:8787") + "/";
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const errors = [];

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png` }); };
  // A fake controller the page can read through the standard Gamepad API.
  await page.addInitScript(() => {
    const pad = { id: "Test Pad (STANDARD GAMEPAD)", index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad;
    navigator.getGamepads = () => [pad];
  });
  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    const id = await LT.deriveIdentity(["ui", "input", "drive" + Date.now()], "uiinput@x");
    id._guest = true;
    await startKernel(id);
  });
  await page.waitForFunction(() => window.kernel && window.kernel.id, null, { timeout: 45000 });
  await page.waitForTimeout(1200);
  const lastFrame = () => page.frames().filter((f) => f !== page.mainFrame()).pop();
  const open = async (p) => { await page.evaluate((x) => kernel.call("shell.open", [x]), p); await page.waitForTimeout(1500); return lastFrame(); };

  // ---- Appearance -----------------------------------------------------------------------------
  await page.evaluate(() => kernel.call("shell.panel", ["desk", "look"]));
  await page.waitForSelector(".sh-lk", { timeout: 8000 });
  const lookText = await page.locator(".sh-lk").innerText();
  ok(!/Multitask button/.test(lookText), "Appearance no longer carries the multitask button switch");
  ok(/Theme/.test(lookText) && /Motion/.test(lookText) && /Larger touch targets/.test(lookText) && /Focus ring/.test(lookText), "Appearance offers real, adjustable choices");
  ok(/Controller/.test(lookText) && /Ctrl/.test(lookText), "Appearance lists keyboard and controller conventions");
  await shot("01-appearance");
  await page.locator('.sh-lk .seg[data-k="theme"] button[data-v="dark"]').click();
  ok(await page.evaluate(() => document.documentElement.getAttribute("data-lt-theme")) === "dark", "theme applies to the shell");
  await shot("02-appearance-dark");
  await page.locator(".sh-lk input[type=range]").fill("150");
  await page.locator(".sh-lk input[type=range]").dispatchEvent("input");
  ok(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--lt-zoom").trim()) === "1.5", "size changes the zoom");
  // Whatever the engine, a sized page still fills the window edge to edge.
  const fill = await page.evaluate(() => {
    const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--lt-zoom")) || 1;
    const r = document.body.getBoundingClientRect();
    const bar = document.querySelector(".sh-bar");
    const br = bar ? bar.getBoundingClientRect() : null;
    return { z, w: r.width, h: r.height, vw: document.documentElement.clientWidth, vh: innerHeight,
      barBottom: br ? br.bottom : -1, px: LT.chrome.px(150) };
  });
  ok(fill.z === 1.5, "size writes --lt-zoom");
  ok(Math.abs(fill.w - fill.vw) < 2 && Math.abs(fill.h - fill.vh) < 2, "sized page fills the window (" + fill.w + "x" + fill.h + " of " + fill.vw + "x" + fill.vh + ")");
  ok(fill.barBottom < 0 || Math.abs(fill.barBottom - fill.vh) < 2, "taskbar stays on the bottom edge");
  ok(fill.px === 100, "screen px convert to page px");
  await page.locator("[data-reset-size]").click();
  await page.keyboard.press("Escape");

  // ---- apps follow the theme ------------------------------------------------------------------
  const hub = await open(["hub", "hub"]);
  await hub.waitForSelector(".hb-item, .hb-empty", { timeout: 15000 });
  ok(await hub.evaluate(() => document.documentElement.getAttribute("data-lt-theme")) === "dark", "app frames receive the theme");
  await shot("03-hub-dark");
  await page.evaluate(() => LT.chrome.set({ theme: "light", motion: "reduce" }));
  await page.waitForTimeout(200);
  ok(await hub.evaluate(() => document.documentElement.getAttribute("data-lt-theme") === "light" && document.documentElement.getAttribute("data-lt-motion") === "reduce"), "changes reach open apps live");

  // ---- system shortcuts from inside an app ----------------------------------------------------
  const fx = await open(["hub", "engine", "filer"]);
  await fx.waitForSelector(".fx-row", { timeout: 15000 });
  const activeTitle = () => page.evaluate(() => (document.querySelector(".sh-tab.on .nm") || {}).textContent || "");
  ok(/filer/.test(await activeTitle()), "filer is active");
  await fx.locator("#fx-list").press("Control+Tab");
  await page.waitForTimeout(400);
  ok(!/filer/.test(await activeTitle()), "Ctrl+Tab inside an app switches to the next app");
  await page.keyboard.press("Meta+2");
  await page.waitForTimeout(400);
  const second = await activeTitle();
  ok(second.length > 0, "⌘2 goes to the second app (" + second + ")");

  // ---- controller -------------------------------------------------------------------------------
  await page.evaluate(() => kernel.call("shell.open", [["hub", "hub"]]));
  await page.waitForTimeout(800);
  const h2 = lastFrame();
  await page.evaluate(() => window.dispatchEvent(new Event("gamepadconnected")));
  const press = async (i) => {
    await page.evaluate((b) => { window.__pad.buttons[b].pressed = true; window.__pad.buttons[b].value = 1; }, i);
    await page.waitForTimeout(120);
    await page.evaluate((b) => { window.__pad.buttons[b].pressed = false; window.__pad.buttons[b].value = 0; }, i);
    await page.waitForTimeout(160);
  };
  const hubFrame = page.frames().find((f) => f.url() === "about:srcdoc" && f !== page.mainFrame() && f.name() === "") || h2;
  await press(13); await press(13); await press(13);
  const focusedIn = async () => {
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      const t = await f.evaluate(() => (document.activeElement && document.activeElement !== document.body) ? (document.activeElement.className || document.activeElement.tagName) : "").catch(() => "");
      if (t) return t;
    }
    return "";
  };
  const foc = await focusedIn();
  ok(!!foc, "D-pad moves focus inside the active app (" + foc + ")");
  ok(await page.evaluate(() => document.documentElement.getAttribute("data-lt-input")) === "pad", "controller input shows the focus ring");
  await shot("04-pad-focus");
  await press(3);
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => document.querySelector(".sh-menu.on") != null), "Y opens Start");
  await press(1);
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => document.querySelector(".sh-menu.on") == null), "B closes Start");

  // ---- full screen: the button is always there ---------------------------------------------------
  await page.evaluate(() => kernel.call("shell.fullscreen", [true]));
  await page.waitForTimeout(600);
  ok(await page.evaluate(() => !!document.querySelector("#sh-cap.on")), "full screen shows the multitask button by default, on a computer too");
  await shot("05-fullscreen");
  await page.evaluate(() => kernel.call("shell.fullscreen", [false]));
} catch (e) {
  fail++;
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}
for (const e of errors) console.error(e);
ok(!errors.filter((e) => !/signal|euss|WebSocket|ERR_|net::|favicon|mshots|microlink|arcgis|tile|Permissions/i.test(e)).length, "no page errors");
console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
