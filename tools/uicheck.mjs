#!/usr/bin/env node
/** tools/uicheck.mjs — Port settings DOM smoke; probes orchestrator LT_HTTP (no local static server). */
import { chromium } from "playwright";

const URL = (process.env.LT_HTTP || "http://127.0.0.1:8787") + "/";
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => {
    fail++;
    console.error("PAGEERROR:", e.message);
    if (e.stack) console.error(e.stack);
  });
  await page.goto(URL, { waitUntil: "load" });

  await page.click("#go");
  ok(await page.locator("#warn").isVisible(), "blank login warns");
  await page.click("#go");
  await page.waitForFunction(() => window.kernel && window.kernel.id, null, { timeout: 45000 });
  await page.waitForSelector("#sh-plus", { timeout: 15000 });

  /** Sandboxed apps render in srcdoc iframes; host page keeps kernel.config / greet. */
  async function appFrameWith(selector, timeout = 15000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      for (const f of page.frames()) {
        if (f === page.mainFrame()) continue;
        if (await f.locator(selector).count().catch(() => 0)) return f;
      }
      await page.waitForTimeout(50);
    }
    throw new Error("no app frame: " + selector);
  }

  await page.click("#sh-plus");
  await page.waitForSelector(".sh-menu.on", { timeout: 10000 });
  await page.waitForSelector(".sh-menu .row.shelf .lab", { timeout: 10000 });
  ok(await page.locator(".sh-menu .row.shelf .lab").filter({ hasText: "Engineers and Systems" }).count() === 1,
    "root shows Engineers and Systems shelf");

  await page.locator(".sh-menu .row.shelf .lab").filter({ hasText: "Engineers and Systems" }).click();
  await page.waitForFunction(() => {
    const labels = [...document.querySelectorAll(".sh-menu .row:not(.shelf) .lab")]
      .map((e) => (e.childNodes[0] && e.childNodes[0].textContent || e.textContent).trim());
    return labels.includes("filer") && labels.includes("viewer");
  }, null, { timeout: 10000 });
  const shelfApps = await page.$$eval(".sh-menu .row:not(.shelf) .lab", (n) =>
    n.map((e) => (e.childNodes[0] && e.childNodes[0].textContent || e.textContent).trim()));
  ok(shelfApps.includes("filer") && shelfApps.includes("port") && shelfApps.includes("contact")
    && shelfApps.includes("ops") && shelfApps.includes("editor") && shelfApps.includes("viewer")
    && shelfApps.includes("mi") && shelfApps.includes("hub"),
    "shelf lists default apps");
  ok(!shelfApps.includes("shell"), "shell not in shelf");
  ok(await page.locator(".sh-menu .row.shelf .lab").filter({ hasText: /^MI$/ }).count() === 0,
    "no lonely MI shelf");

  await page.click("#sh-back");
  await page.waitForSelector(".sh-menu.on");
  ok(await page.locator(".sh-menu .row.shelf .lab").filter({ hasText: "Engineers and Systems" }).count() === 1,
    "back from shelf returns to root");

  await page.locator(".sh-menu .row.shelf .lab").filter({ hasText: "Engineers and Systems" }).click();
  await page.fill("#sh-q", "editor");
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".sh-menu .row:not(.shelf) .lab")]
      .some((e) => e.textContent.includes("editor")), null, { timeout: 5000 });
  ok(await page.locator(".sh-menu .row:not(.shelf) .lab").filter({ hasText: "editor" }).count() >= 1,
    "search finds app from inside shelf");
  await page.fill("#sh-q", "");
  await page.waitForFunction(() => {
    const t = document.querySelector("#sh-title");
    return t && t.style.display !== "none" && t.textContent === "Engineers and Systems";
  }, null, { timeout: 5000 });
  ok((await page.locator("#sh-title").innerText()) === "Engineers and Systems",
    "clearing search restores shelf");

  await page.click("#sh-back");
  await page.fill("#sh-q", "port");
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".sh-menu .row:not(.shelf) .lab")]
      .some((e) => e.textContent.includes("port")), null, { timeout: 5000 });
  ok(await page.locator(".sh-menu .row:not(.shelf) .lab").filter({ hasText: "port" }).count() >= 1,
    "search finds app from root");
  await page.fill("#sh-q", "");

  await page.locator(".sh-menu .row.shelf .lab").filter({ hasText: "Engineers and Systems" }).click();
  await page.locator(".sh-menu .row:not(.shelf) .lab").filter({ hasText: "filer" }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".sh-tab .nm")].some((n) => n.textContent.trim() === "filer"),
    null, { timeout: 15000 });
  ok(await page.locator(".sh-tab .nm").filter({ hasText: "filer" }).count() >= 1,
    "clicking shelf app launches it");

  await page.evaluate(() => window.kernel.run(["hub", "engine", "port"], document.body, { cmd: "settings" }));
  const port = await appFrameWith("#cf-device");
  await port.waitForSelector("#cf-device", { timeout: 15000 });

  const groups = await port.$$eval(".lt-ui-grp > summary", (n) => n.map((s) => s.textContent.trim()));
  ok(groups.length === 7, "settings render one group per home (got " + groups.length + ")");
  ok(groups.some((t) => /^Carry/.test(t)), "carry group appears");
  ok(!(await port.$("#cf-enabled")), "no global carry publish switch");
  ok(await port.$("#cf-maxConcurrent"), "carry maxConcurrent field");
  ok(groups.some((t) => /Handshake/.test(t) && /port\.policy/.test(t)), "handshake group names port.policy");
  ok(groups.filter((t) => /^This device/.test(t)).length === 1, "exactly one device-local group");
  // The old panel had a second settings mechanism bolted beside this one; there is only one now.
  ok(!(await port.$("#p-cfg-carry")), "carry lives inside the one settings frame");
  ok(!(await port.$("#cf-block")) && !(await port.$("#cf-providers")), "no leftover carrier JSON boxes");

  ok(await port.$$eval(".lt-ui-grp", (n) => n.filter((d) => d.open).length) === 3, "three groups start open");
  await port.$$eval(".lt-ui-grp", (n) => n.forEach((d) => { d.open = true; }));

  const LANES = '[data-rows="carry"]';
  const SUGGEST = '[data-rows="carry-suggest"]';
  const lanes = await port.$$eval(LANES + " .lt-ui-row-name", (n) => n.map((e) => e.textContent.trim()));
  const want = await page.evaluate(() => window.kernel.config.carry.lanes.map((l) => l.kind));
  ok(lanes.length === want.length && lanes.every((k, i) => k === want[i]),
    "lane list mirrors config order (got " + lanes.join(",") + ")");
  ok(await port.$$eval(LANES + " .lt-ui-sw", (n) => n.length) === lanes.length, "every lane has an on/off switch");
  const notes = await port.$$eval(LANES + " .lt-ui-row-note", (n) => n.map((e) => e.textContent.trim()));
  ok(notes.length === lanes.length && notes.every((t) => t.length > 4), "each lane explains itself in plain words");
  const detail = await port.locator(LANES + " .lt-ui-row-detail").first().innerText();
  ok(/·/.test(detail) && /(any size|up to)/.test(detail), "lane summary states reach and pace: " + detail);

  ok(await port.$(SUGGEST), "suggest lane list mount exists");
  ok(await port.locator(".lt-ui-rows-hd").filter({ hasText: "Used by your contacts" }).count() > 0,
    "suggest section has heading");
  ok(await port.locator(".lt-ui-rows-note").filter({ hasText: "Endpoints your contacts" }).count() > 0,
    "suggest section has blurb");
  ok(await port.locator(SUGGEST + " .lt-ui-rows-empty").isVisible(),
    "fresh node shows suggest empty state (no contacts)");

  await port.$$eval(LANES + " .lt-ui-row-exp", (n) => n.forEach((d) => { d.open = true; }));
  ok(await port.$("#cf-lane-0-timeoutMs"), "lane timeout is editable");
  ok(!(await port.$("#cf-lane-0-with")), "the first lane cannot race the one above it");
  ok(await port.$("#cf-lane-1-with"), "later lanes may race their neighbour");

  const ipfsIdx = want.indexOf("ipfs");
  const httpIdx = want.indexOf("http");
  if (ipfsIdx >= 0) {
    ok(await port.$("#cf-lane-" + ipfsIdx + "-gateway"), "ipfs lane exposes gateway field");
    ok((await port.inputValue("#cf-lane-" + ipfsIdx + "-gateway")).includes("ipfs"),
      "ipfs gateway field is prefilled from config");
  }
  if (httpIdx >= 0) {
    ok(await port.$("#cf-lane-" + httpIdx + "-base"), "http lane exposes base field");
    ok(await port.$("#cf-lane-" + httpIdx + "-method"), "http lane exposes method field");
    ok(await port.$("#cf-lane-" + httpIdx + "-push"), "http lane has publish switch");
    ok(await port.$("#cf-lane-" + httpIdx + "-user"), "http lane exposes user field");
    const passEl = await port.$("#cf-lane-" + httpIdx + "-pass");
    ok(passEl, "http lane exposes pass field");
    ok(await passEl.getAttribute("type") === "password", "http pass renders as password input");
  }

  await port.waitForFunction(() => (document.querySelector("#w-greet") || {}).textContent, null, { timeout: 15000 });
  const where = await port.locator("#w-greet").innerText();
  ok(where.includes("/contact/") && where.includes("/config/greet"), "greet shows signed home");
  ok(where.includes("port.policy"), "greet keeps covenant layer visible");
  ok(/live ≤\d+f/.test(where), "greet shows live clamped pace");

  const MSG = "#p-cfg-set .lt-ui-msg";
  const save = async () => {
    await port.$eval(MSG, (el) => { el.textContent = ""; });
    await port.click('#p-cfg-set [data-a="save"]');
    await port.waitForFunction((s) => document.querySelector(s).textContent !== "", MSG, { timeout: 20000 });
    return port.locator(MSG).innerText();
  };

  await port.fill("#cf-maxFrames", "99");
  ok((await save()).includes("maxFrames"), "refused save names maxFrames");
  ok(await page.evaluate(() => window.kernel.greet.caps().maxFrames) === 3, "refused save writes nothing");
  await port.fill("#cf-maxFrames", "3");

  await port.fill("#cf-signalUrl", "http://nope");
  ok((await save()).includes("ws://"), "bad signalUrl refused");
  await port.fill("#cf-signalUrl", "wss://euss.myeus.com");

  await port.fill("#cf-gapMs", "30000");
  ok(/saved/.test(await save()), "save reports saved");
  ok(await page.evaluate(() => window.kernel.greet.caps().gapMs) === 30000, "gapMs in force");
  ok(await port.inputValue("#cf-gapMs") === "30000", "form refilled from live caps");

  await port.fill("#cf-signalUrl", "ws://127.0.0.1:1/");
  const t0 = Date.now();
  ok(/saved/.test(await save()), "save completes against dead signal");
  ok(Date.now() - t0 < 12000, "save does not wait on login");
  await port.fill("#cf-signalUrl", "wss://euss.myeus.com");
  await save();

  await port.fill("#cf-maxConcurrent", "5");
  ok(/saved/.test(await save()), "carry knobs save with the rest of the panel");
  ok(await page.evaluate(() => window.kernel.config.carry.maxConcurrent) === 5, "carry maxConcurrent persisted");

  // A lane edit saves itself: reordering is the verb here, so it must not wait on Save.
  const second = await page.evaluate(() => window.kernel.config.carry.lanes[1].kind);
  await port.click(LANES + ' .lt-ui-row:nth-child(2) [data-a="up"]');
  await page.waitForFunction((k) => window.kernel.config.carry.lanes[0].kind === k, second, { timeout: 20000 });
  ok(await port.$$eval(LANES + " .lt-ui-row-name", (n) => n[0].textContent.trim()) === second,
    "moving a lane up persists and repaints in the new order");
  await port.click(LANES + ' .lt-ui-row:nth-child(2) [data-a="up"]');
  await page.waitForFunction((k) => window.kernel.config.carry.lanes[1].kind === k, second, { timeout: 20000 });

  const firstRow = port.locator(LANES + " .lt-ui-row").first();
  await firstRow.locator('[data-a="sw"]').click();
  await port.waitForFunction((sel) => {
    const row = document.querySelector(sel);
    return row && row.classList.contains("off") && row.classList.contains("user-off");
  }, LANES + " .lt-ui-row", { timeout: 20000 });
  ok(await firstRow.evaluate((el) => el.classList.contains("off") && el.classList.contains("user-off")),
    "toggling a lane off marks .off.user-off");
  ok(await firstRow.locator(".lt-ui-row-name").evaluate((el) =>
    getComputedStyle(el).textDecorationLine.includes("line-through")),
    "user-off lane name is struck through");
  ok(await page.evaluate(() => window.kernel.config.carry.lanes[0].on) === false,
    "toggling a lane off persists without Save");
  await firstRow.locator('[data-a="sw"]').click();
  await port.waitForFunction((sel) => {
    const row = document.querySelector(sel);
    return row && !row.classList.contains("user-off");
  }, LANES + " .lt-ui-row", { timeout: 20000 });

  // A refused lane edit must say why and leave nothing half-applied in the box.
  await port.fill("#cf-lane-0-timeoutMs", "1");
  await port.locator("#cf-lane-0-timeoutMs").blur();
  await port.waitForSelector(".lt-ui-toast", { timeout: 20000 });
  ok(/timeout/i.test(await port.locator(".lt-ui-toast").first().innerText()), "refused lane edit names the field");
  ok(await page.evaluate(() => window.kernel.config.carry.lanes[0].timeoutMs) !== 1, "refused lane edit writes nothing");
  ok(await port.inputValue("#cf-lane-0-timeoutMs") !== "1", "the row snaps back to what is actually stored");

  await port.waitForFunction(() => /port\.policy/.test(document.querySelector("#p-bd").textContent), null, { timeout: 10000 });
  const body = await port.locator("#p-bd").innerText();
  ok(body.includes("greet.hi") && body.includes("port.policy"), "self panel names both layers");

  await page.evaluate(() => window.kernel.run(["hub", "poc", "contact"], document.body));
  const contact = await appFrameWith(".ct-tabs button[data-tab=introduced]");
  await contact.waitForSelector(".ct-tabs button[data-tab=introduced]", { timeout: 15000 });
  ok(await contact.locator(".ct-tabs button[data-tab=introduced]").count() === 1,
    "contact app exposes Introduced tab");
  await contact.click(".ct-tabs button[data-tab=introduced]");
  ok(await contact.locator("#c-introduced").isVisible(), "Introduced panel visible");
  await contact.waitForFunction(() =>
    /arrived through an introduction/i.test(document.querySelector("#c-introduced")?.innerText || ""),
    null, { timeout: 10000 });
  ok(/arrived through an introduction/i.test(await contact.locator("#c-introduced").innerText()),
    "Introduced tab explains empty state");

  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: false });
} catch (e) {
  fail++;
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
