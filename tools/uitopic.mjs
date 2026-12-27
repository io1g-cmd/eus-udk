#!/usr/bin/env node
/** tools/uitopic.mjs — Topic / Me / tags / Hub / Activity UI drive against LT_HTTP. SHOTS=dir saves screenshots. */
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
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    const id = await LT.deriveIdentity(["ui", "topic", "drive" + Date.now()], "uitopic@x");
    id._guest = true;
    await startKernel(id);
  });
  await page.waitForFunction(() => window.kernel && window.kernel.id, null, { timeout: 45000 });
  await page.waitForTimeout(1500);
  const appFrame = async (path) => {
    await page.evaluate((p) => kernel.call("shell.open", [p]), path);
    await page.waitForTimeout(1500);
    const frames = page.frames().filter((f) => f !== page.mainFrame());
    return frames[frames.length - 1];
  };

  // ---- Topic: answers live where they land -----------------------------------------------
  const wt = await appFrame(["hub", "poc", "worldtalk"]);
  await wt.click('.wt-nav button[data-tab="topic"]');
  await wt.waitForSelector("[data-top]", { timeout: 10000 });
  ok(await wt.locator(".tp-dock").count() === 0, "no bottom dock: answers sit on the cards");
  await wt.click("[data-top]");
  await wt.waitForSelector(".tp-host.top .tp-inline .tp-subj-in-put", { timeout: 5000 });
  ok(await wt.locator(".tp-sheet").count() === 0, "new topic is written in place, not in a sheet");
  ok(await wt.locator(".tp-bar button small").count() === 9, "toolbar icons carry short words");
  await wt.waitForTimeout(400);
  await shot("01-new-topic-inline");
  await wt.fill(".tp-subj-in-put", "Coffee in Taipei");
  await wt.fill(".tp-cv-text", "Where do you get the best pour-over?");
  await wt.click(".tp-inline [data-send]");
  await wt.waitForSelector("#tp-list > .tp-card.on", { timeout: 10000 });
  await wt.waitForTimeout(700);
  await shot("02-focus-handles");
  ok(await wt.locator("#tp-list > .tp-card.on .tp-ans-al").isVisible(), "focused card shows the alongside slot under it");
  ok(await wt.locator("#tp-list > .tp-card.on .tp-ans-dp").isVisible(), "focused card shows the under-it tab on its right edge");
  const firstKey = await wt.locator("#tp-list > .tp-card.on").getAttribute("data-k");

  // Under it: step into the card's layer, composer at the top of that layer
  await wt.click("#tp-list > .tp-card.on .tp-ans-dp");
  await wt.waitForSelector(".tp-host.top.deep .tp-inline", { timeout: 8000 });
  await wt.waitForTimeout(500);
  await shot("03-deeper-inline");
  ok(await wt.locator(".tp-inline-hd").innerText().then((t) => t.length > 0), "inline composer says where it lands");
  await wt.fill(".tp-cv-text", "Simple Kaffa, every time");
  await wt.click(".tp-inline [data-send]");
  await wt.waitForTimeout(1200);
  const insideFirst = await wt.locator("#tp-list > .tp-card").first().innerText();
  ok(/Simple Kaffa/.test(insideFirst), "the answer lands at the top of the layer it was written in");
  await shot("04-deeper-landed");

  // Alongside: composer opens right under the focus, post appears right there
  await wt.click("#tp-list > .tp-card.on .tp-ans-al");
  await wt.waitForSelector("#tp-list > .tp-host .tp-inline", { timeout: 5000 });
  const hostAfterFocus = await wt.evaluate(() => {
    const h = document.querySelector("#tp-list > .tp-host");
    return !!(h && h.previousElementSibling && h.previousElementSibling.classList.contains("tp-card"));
  });
  ok(hostAfterFocus, "alongside composer opens directly under the focused card");
  await wt.waitForTimeout(500);
  await shot("05-along-inline");
  await wt.fill(".tp-cv-text", "Fika Fika is better");
  await wt.click(".tp-inline [data-send]");
  await wt.waitForTimeout(1200);
  const order = await wt.$$eval("#tp-list > .tp-card", (els) => els.map((e) => e.innerText));
  const iA = order.findIndex((t) => /Simple Kaffa/.test(t)), iB = order.findIndex((t) => /Fika Fika/.test(t));
  ok(iA >= 0 && iB === iA + 1, "alongside answer lands right after the post it answers");
  await shot("06-along-landed");

  // Long words overflow to /store
  const long = "Word ".repeat(400);
  const deep = await page.evaluate(async (text) => {
    const at = await kernel.call("topic.scan", { scope: "all", sort: "new", limit: 5 });
    const made = await kernel.call("topic.post", { kind: "note", parent: at.items[0].path, text });
    const full = await kernel.call("topic.word", { path: made.path });
    return { inline: made.text.length, store: made.store, full: full.length };
  }, long);
  ok(deep.inline <= 800 && deep.store && deep.store.text[0] === "store", "long words keep an excerpt, the rest goes to /store");
  ok(deep.full === long.length, "topic.word returns the whole text");

  // Right-click menu, then open as thread: the nav stays
  const focus = wt.locator("#tp-list > .tp-card.on").first();
  const box = await focus.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + 30, { button: "right" });
  await wt.waitForSelector(".tp-ctx", { timeout: 3000 });
  ok(await wt.locator(".tp-ctx").count() === 1, "right-click opens card menu");
  await wt.click('.tp-ctx [data-c="room"]');
  await wt.waitForSelector("#tp-room .tp-room-root", { timeout: 8000 });
  ok(await wt.locator("#wt-nav").isVisible(), "opening a post keeps the bottom navigation");
  ok(await wt.locator("#tp-root-acts [data-deeper]").count() === 1, "thread offers the same two answers on its post");
  await shot("07-thread");

  // ---- Me & Settings ---------------------------------------------------------------------
  await wt.click('.wt-nav button[data-tab="me"]');
  await wt.waitForSelector("#wt-me-card", { timeout: 5000 });
  ok(/Meta Space/.test(await wt.locator(".wt-scroll").innerText()), "Me offers Meta Space");
  ok(await wt.locator('[data-set="name"], #wt-me-edit-name').count() === 0, "name is not a stray block on Me");
  await shot("08-me");
  await wt.click('[data-set="settings"]');
  await wt.waitForSelector('[data-set="pg:privacy"]', { timeout: 5000 });
  ok(await wt.locator('[data-set^="pg:"]').count() === 6, "settings grouped in six kinds");
  await shot("09-settings");
  await wt.click('[data-set="pg:privacy"]');
  await wt.waitForSelector('[data-set="rr"]', { timeout: 5000 });
  ok(await wt.locator('[data-set="rr"]').count() === 1, "read receipts live under Privacy");
  await shot("10-privacy");
  await wt.click("#wt-back");
  await wt.click('[data-set="pg:chats"]');
  await wt.waitForSelector('[data-set="enterSend"]', { timeout: 5000 });
  ok(await wt.locator(".wt-tier.device").count() >= 2, "device-level settings are marked as this device");
  await shot("11-chats-settings");
  await wt.click("#wt-back");
  await wt.click("#wt-back");
  await wt.click("#wt-me-card");
  await wt.waitForSelector("#wt-pf-av", { timeout: 5000 });
  ok(await wt.locator('[data-set="tid"]').count() === 1, "profile shows TraceID apart from name");
  await shot("12-profile");

  // ---- Tag law tree ----------------------------------------------------------------------
  await wt.click("#wt-back");
  await wt.click('.wt-nav button[data-tab="contacts"]');
  await wt.waitForSelector("#wt-labels-entry", { timeout: 5000 });
  await wt.click("#wt-labels-entry");
  await wt.waitForSelector("#wt-tag-list .wt-cell", { timeout: 5000 });
  await wt.locator("#wt-tag-list .wt-cell").first().click();
  await wt.waitForSelector(".wt-tree-row", { timeout: 8000 });
  ok(await wt.locator(".wt-tree-row").count() >= 6, "tag laws start from the six roots");
  await wt.locator('.wt-tree-row [data-tw="profile"]').click();
  await wt.waitForTimeout(800);
  await wt.locator('.wt-tree-row [data-tw^="profile/"]').first().click();
  await wt.waitForTimeout(800);
  const treeText = await wt.locator(".wt-tree").innerText();
  ok(/Mine|我的/.test(treeText), "homes fold into a person row");
  ok(/Name, photo|Chats|App & desk|名稱|聊天/.test(treeText), "main sub-paths carry a hint, not just a folder name");
  await shot("13-tag-tree");

  // ---- Hub ---------------------------------------------------------------------------------
  const hub = await appFrame(["hub", "hub"]);
  await hub.waitForSelector(".hb-tile, .hb-empty", { timeout: 20000 });
  await page.waitForTimeout(600);
  await shot("14-hub-browse");
  const hubText = await hub.locator("#hb-bd").innerText();
  ok(!/\/hub\//.test(hubText), "Hub never shows /hub/… paths");
  ok((await hub.locator(".hb-crumb button").allInnerTexts()).join() === "Hub", "Browse opens at the hub root layer");
  ok(await hub.locator(".hb-tile").count() >= 8, "the root layer lists its runnable apps as cards");
  ok(await hub.locator(".hb-ico img").count() >= 5, "seeded programs show their signed icons");
  await hub.locator(".hb-tile .hb-nm").first().click();
  await hub.waitForSelector(".hb-sheet .hb-facts", { timeout: 10000 });
  await shot("15-hub-detail");
  ok(await hub.locator(".hb-sheet .hb-signer").count() >= 1, "detail lists signers");
  await hub.click(".hb-sheet [data-x]");
  await hub.click('.hb-tabs button[data-tab="library"]');
  await hub.waitForSelector(".hb-item[data-row]", { timeout: 10000 });
  ok(await hub.locator(".hb-acts.on").count() === 0, "library rows start collapsed");
  await hub.locator(".hb-item[data-row]").first().click();
  await hub.waitForSelector(".hb-acts.on", { timeout: 3000 });
  ok(await hub.locator(".hb-acts.on [data-a]").count() >= 4, "tapping a row reveals its actions");
  await shot("16-hub-library");
  const pkgInfo = await page.evaluate(() => kernel.call("pkg.progress", { path: ["hub", "poc", "worldtalk"] }));
  ok(pkgInfo && pkgInfo.files >= 2 && pkgInfo.total > 0, "package progress counts program + icon by signed size");

  // ---- Activity ----------------------------------------------------------------------------
  await page.evaluate(() => kernel.call("activity.setPrefs", { port: false }));
  await page.evaluate(() => kernel.call("activity.now"));
  const local = await page.evaluate(async () => {
    const r = await kernel.call("activity.read", {});
    return (r.kinds.port || []).some((d) => d.meshed === false);
  });
  ok(local, "a kind off the mesh is still recorded on this device");
  const act = await appFrame(["hub", "engine", "key"]);
  await act.waitForSelector(".ac-card, .ac-empty", { timeout: 10000 });
  await act.click('.ac-tabs button[data-tab="kinds"]');
  await act.waitForSelector(".ac-kind", { timeout: 5000 });
  ok(/Mesh/.test(await act.locator("#ac-bd").innerText()), "kinds say Mesh, not Sign");
  await shot("17-activity-kinds");
} catch (e) {
  fail++;
  console.error(e);
} finally {
  await browser.close().catch(() => {});
}
for (const e of errors) console.error(e);
ok(!errors.filter((e) => !/signal|euss|WebSocket|ERR_|net::|favicon|mshots|microlink|arcgis/i.test(e)).length, "no page errors");
console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
