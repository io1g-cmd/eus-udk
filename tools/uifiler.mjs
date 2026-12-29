#!/usr/bin/env node
/** tools/uifiler.mjs — gate (answers, auto-open), Filer, Editor, Viewer, WorldTalk nav against LT_HTTP. SHOTS=dir saves screenshots. */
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
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  await page.route("https://example.com/**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: "<!doctype html><title>Omni</title><h1>Hello web</h1><p><a href=\"eus:/hub\">hub</a> <a href=\"https://example.com/next\">next</a></p><img src=\"/pic.png\" alt=\"pic\"><script>window.__ran=1</script>",
  }));

  // ---- gate ------------------------------------------------------------------------------
  await page.goto(URL, { waitUntil: "load" });
  await page.waitForSelector("#gate .g-brand");
  ok(/never forget/.test(await page.locator("#gate").innerText()), "gate explains answer 1");
  ok(/TraceID/.test(await page.locator("#tid-wrap").innerText()) && /address/i.test(await page.locator("#tid-wrap").innerText()), "TraceID carries a short explanation");
  const vp = await page.getAttribute('meta[name="viewport"]', "content");
  ok(/maximum-scale=1/.test(vp), "focus never zooms the page");
  await shot("01-gate");
  const tag = "ui" + Date.now().toString(36);
  await page.fill("#q1", " Ma ry-Ann ");
  await page.fill("#q2", "Blue Lake!");
  await page.fill("#q3", "Pass Word 1");
  await page.fill("#tid", tag + "@ui");
  ok(await page.isChecked("#auto"), "auto-open is offered by default for a new key");
  await page.click("#go");
  // offerPin asks for a PIN on first start: skip it.
  await page.waitForTimeout(1200);
  const asked = page.getByText("Have you used these answers on EUS before?");
  ok(await asked.count() === 1, "when old and new readings differ, the gate asks once");
  await shot("01b-ask");
  await page.getByRole("button", { name: "Confirm" }).click();
  for (let i = 0; i < 6 && !(await page.evaluate(() => !!(window.kernel && window.kernel.id))); i++) {
    await page.waitForTimeout(700);
    const cancel = page.getByRole("button", { name: /Cancel|Skip|Later/ }).first();
    if (await cancel.count() && await cancel.isVisible()) await cancel.click().catch(() => {});
  }
  await page.waitForFunction(() => window.kernel && window.kernel.id, null, { timeout: 45000 });
  const pub1 = await page.evaluate(() => kernel.id.pubHex);
  const same = await page.evaluate(async () => (await LT.deriveIdentity(["maryann", "BLUELAKE", "Pass Word 1"], "x@y")).pubHex);
  ok(same === pub1, "answers 1+2 fold case, spaces and symbols; answer 3 stays exact");
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.kernel && window.kernel.id, null, { timeout: 45000 }).catch(() => {});
  const pub2 = await page.evaluate(() => window.kernel && kernel.id.pubHex).catch(() => "");
  ok(pub2 === pub1, "reopening the page opens the key automatically");

  // ---- Filer -------------------------------------------------------------------------------
  await page.evaluate(async () => {
    const home = kernel.trust.profileHome();
    await kernel.db.writeText([...home, "notes", "hello.md"], "# Hello\n\nThis is **EUS**.\n\n- one\n- two\n");
    await kernel.db.writeText([...home, "notes", "data.json"], JSON.stringify({ a: 1, b: [1, 2, { c: "x" }] }));
    await kernel.db.writeText([...home, "notes", "app.js"], "// test\nfunction hi(name) {\n  return `hi ${name}`;\n}\n");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#4a8cf7"/><circle cx="200" cy="150" r="80" fill="#fff"/></svg>`;
    await kernel.db.write([...home, "notes", "pic.svg"], new TextEncoder().encode(svg), { mime: "image/svg+xml" });
  });
  const filer = async () => {
    await page.evaluate(() => kernel.call("shell.open", [["hub", "engine", "filer"]]));
    await page.waitForTimeout(1500);
    const frames = page.frames().filter((f) => f !== page.mainFrame());
    return frames[frames.length - 1];
  };
  const fx = await filer();
  await fx.waitForSelector(".fx-side", { timeout: 15000 });
  ok(await fx.locator(".fx-side button").count() >= 10, "sidebar: roots, my homes, bookmarks");
  await fx.locator(".fx-side button").filter({ hasText: /My profile|我的資料/ }).click();
  await fx.waitForSelector('.fx-row[data-n="notes"]', { timeout: 10000 });
  await fx.dblclick('.fx-row[data-n="notes"]');
  await fx.waitForSelector('.fx-row[data-n="hello.md"]', { timeout: 10000 });
  await shot("02-filer");
  ok(await fx.locator(".fx-head [data-sort]").count() === 4, "list has sortable columns");
  const addr = fx.locator("#fx-addr");
  await fx.waitForFunction(() => /~/.test((document.querySelector("#fx-addr") || {}).value || ""));
  ok(/~/.test(await addr.inputValue()), "omnibox shows ~ for my home");
  await fx.click('.fx-row[data-n="hello.md"]');
  await addr.click();
  await addr.fill("https://example.com/pasted");
  ok(await fx.locator(".fx-row.sel").count() === 1, "pasting a URL keeps the file selected");
  await addr.press("Escape");
  ok(/~/.test(await addr.inputValue()) && await fx.locator(".fx-row.sel").count() === 1, "Escape restores the folder and the selection");
  // multi-select + copy + paste
  await fx.click('.fx-row[data-n="hello.md"]');
  await fx.click('.fx-row[data-n="data.json"]', { modifiers: ["Meta"] });
  ok(await fx.locator(".fx-row.sel").count() === 2, "⌘-click adds to the selection");
  await fx.locator("#fx-list").press("Meta+c");
  await fx.locator("#fx-list").press("Meta+v");
  await fx.waitForSelector('.fx-row[data-n="hello 2.md"]', { timeout: 10000 });
  ok(true, "copy + paste duplicates with a free name");
  // rename via F2
  await fx.click('.fx-row[data-n="hello 2.md"]');
  await fx.locator("#fx-list").press("F2");
  await fx.waitForSelector(".fx-row input.rn", { timeout: 3000 });
  await fx.fill(".fx-row input.rn", "renamed.md");
  await fx.press(".fx-row input.rn", "Enter");
  await fx.waitForSelector('.fx-row[data-n="renamed.md"]', { timeout: 10000 });
  ok(true, "F2 renames in place");
  // context menu + properties
  await fx.click('.fx-row[data-n="renamed.md"]', { button: "right" });
  await fx.waitForSelector(".fx-menu", { timeout: 3000 });
  ok(await fx.locator(".fx-menu button").count() >= 10, "context menu offers the full set of operations");
  await shot("03-filer-menu");
  await fx.locator(".fx-menu button").filter({ hasText: /Properties|內容|属性/ }).click();
  await fx.waitForSelector(".fx-props.on .fx-kv", { timeout: 5000 });
  ok(/path law|路徑法條|路径法条/i.test(await fx.locator(".fx-props").innerText()), "properties show the law in force");
  ok(await fx.locator(".fx-props .fx-sig").count() >= 1, "properties list signers");
  await shot("04-filer-props");
  await fx.click(".fx-props [data-x]");
  // delete
  await fx.click('.fx-row[data-n="renamed.md"]');
  await fx.locator("#fx-list").press("Delete");
  await page.waitForTimeout(400);
  await fx.getByRole("button", { name: /^(OK|Confirm|Yes)$/ }).first().click();
  await page.waitForTimeout(1500);
  ok(await fx.locator('.fx-row[data-n="renamed.md"]').count() === 0, "Delete removes the selection");
  await fx.click("#fx-layout");
  await page.waitForTimeout(300);
  ok(await fx.locator(".fx-grid .fx-row").count() >= 4, "grid layout");
  await shot("05-filer-grid");
  await fx.click("#fx-layout");

  const notesAt = await addr.inputValue();
  await addr.click();
  await addr.fill("/hub");
  await addr.press("Enter");
  await fx.waitForFunction(() => (document.querySelector("#fx-addr") || {}).value === "/hub");
  ok(true, "omnibox opens an EUS path");
  await fx.locator("#fx-back").click();
  await fx.waitForFunction((p) => (document.querySelector("#fx-addr") || {}).value === p, notesAt);
  ok(true, "Back returns across the omnibox");
  await fx.locator("#fx-star").click();
  await fx.waitForSelector("#fx-bbar button", { timeout: 8000 });
  ok(await fx.locator("#fx-bbar button").count() >= 1, "star bookmarks this folder");
  await fx.locator("#fx-bbar button").first().click({ button: "right" });
  await fx.locator(".fx-menu button").filter({ hasText: /^Remove$/ }).click();
  await fx.waitForFunction(() => document.querySelectorAll("#fx-bbar button").length === 0);
  ok(true, "right-click removes a bookmark");
  await addr.click();
  await addr.fill("example.com/bare");
  await addr.press("Enter");
  await fx.waitForSelector(".fx-read", { timeout: 15000 });
  ok(/Hello web/.test(await fx.locator(".fx-read").innerText()) && !/__ran/.test(await fx.locator(".fx-read").innerText()), "bare domain opens a reader and does not run scripts");
  ok((await fx.locator(".fx-read img").getAttribute("src")) === "https://example.com/pic.png", "reader images are absolute https");
  ok(await fx.locator("#fx-getapp").isHidden(), "Install as app waits for a .js or .html URL");
  await fx.locator(".fx-read a").filter({ hasText: "hub" }).click();
  await fx.waitForFunction(() => (document.querySelector("#fx-addr") || {}).value === "/hub");
  ok(true, "an eus: link leaves the reader for the tree");
  await addr.click();
  await addr.fill(notesAt);
  await addr.press("Enter");
  await fx.waitForSelector('.fx-row[data-n="app.js"]', { timeout: 10000 });

  // ---- Editor ------------------------------------------------------------------------------
  await fx.click('.fx-row[data-n="app.js"]', { button: "right" });
  await fx.locator(".fx-menu button").filter({ hasText: /Editor/ }).click();
  await page.waitForTimeout(1500);
  let ed = page.frames().filter((f) => f !== page.mainFrame()).pop();
  await ed.waitForSelector("#ed-ta", { timeout: 10000 });
  ok(await ed.locator("#ed-hl .t-k").count() >= 2, "code is highlighted");
  ok(/^1\n2\n3/.test(await ed.locator("#ed-gut").innerText()), "gutter shows line numbers");
  await ed.click("#ed-ta");
  await ed.press("#ed-ta", "Meta+ArrowDown").catch(() => {});
  await ed.locator("#ed-ta").press("End");
  await ed.locator("#ed-ta").type("\nconst x = {");
  await ed.locator("#ed-ta").press("Enter");
  const val = await ed.locator("#ed-ta").inputValue();
  ok(/const x = \{\n  \n\}/.test(val), "Enter auto-indents and closes the bracket");
  ok(await ed.locator("#ed-dot.on").count() === 1, "unsaved changes are marked");
  await ed.locator("#ed-ta").press("Meta+f");
  await ed.fill("#ed-q", "hi");
  await page.waitForTimeout(200);
  ok(/\d+\/\d+/.test(await ed.locator("#ed-cnt").innerText()), "find counts matches");
  await shot("06-editor");
  await ed.locator("#ed-q").press("Escape");
  await ed.locator("#ed-ta").press("Meta+s");
  await page.waitForTimeout(800);
  ok(await ed.locator("#ed-dot.on").count() === 0, "⌘S signs and clears the mark");
  const saved = await page.evaluate(() => kernel.db.resolveText([...kernel.trust.profileHome(), "notes", "app.js"]));
  ok(/const x/.test(saved), "the signed text is the edited text");

  // ---- Viewer ------------------------------------------------------------------------------
  const view = async (name) => {
    await page.evaluate((n) => kernel.call("shell.open", [[...kernel.trust.profileHome(), "notes", n], { program: ["hub", "engine", "viewer"], mode: "open" }]), name);
    await page.waitForTimeout(1500);
    return page.frames().filter((f) => f !== page.mainFrame()).pop();
  };
  let vw = await view("pic.svg");
  await vw.waitForSelector(".vw-stage img", { timeout: 10000 });
  await page.waitForTimeout(400);
  ok(/400 × 300/.test(await vw.locator("#vw-s1").innerText()), "image shows its dimensions");
  await vw.click("#vw-zi");
  ok(/%/.test(await vw.locator("#vw-zl").innerText()), "zoom controls work");
  await shot("07-viewer-image");
  await vw.locator("body").press("ArrowLeft");
  await page.waitForTimeout(800);
  ok((await vw.locator("#vw-name").innerText()) !== "pic.svg", "← steps to the previous file in the folder");
  vw = await view("hello.md");
  await vw.waitForSelector(".vw-doc h1", { timeout: 10000 });
  ok(true, "Markdown renders");
  await shot("08-viewer-md");
  vw = await view("data.json");
  await vw.waitForSelector(".vw-json details", { timeout: 10000 });
  ok(true, "JSON shows as a tree");
  await shot("09-viewer-json");

  // ---- WorldTalk nav ---------------------------------------------------------------------------
  await page.evaluate(() => kernel.call("shell.open", [["hub", "poc", "worldtalk"]]));
  await page.waitForTimeout(1800);
  const wt = page.frames().filter((f) => f !== page.mainFrame()).pop();
  await wt.click('.wt-nav button[data-tab="me"]');
  await wt.click('[data-set="settings"]');
  await page.waitForTimeout(400);
  ok(await wt.locator("#wt-nav").isVisible(), "tab bar stays on sub-pages");
  await wt.click('.wt-nav button[data-tab="contacts"]');
  await wt.waitForSelector("#wt-labels-entry", { timeout: 5000 });
  ok(await wt.locator("#wt-nav").isVisible(), "tab bar stays everywhere");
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
