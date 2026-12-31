// node test/lang.mjs — language detection, fallback, choice, guest pack, hostile values, file://
import { readFileSync, existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createServer } from "http";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

function loadLang(nav, store) {
  globalThis.window = globalThis;
  globalThis.localStorage = store || {
    _d: new Map(),
    getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
    setItem(k, v) { this._d.set(k, String(v)); },
    removeItem(k) { this._d.delete(k); },
  };
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true, writable: true });
  globalThis.document = { documentElement: { lang: "", dir: "" }, head: { appendChild() {} }, createElement() { return { set src(v) {}, addEventListener() {} }; } };
  (0, eval)(readFileSync(join(root, "sys/seed.js"), "utf8"));
  (0, eval)(readFileSync(join(root, "sys/lang.js"), "utf8"));
  return globalThis.LT.Lang;
}

{
  const Lang = loadLang({ language: "zh-HK", languages: ["zh-HK"] });
  ok(Lang.code() === "zh-TW", "zh-HK -> zh-TW");
}
{
  const Lang = loadLang({ language: "zh-SG", languages: ["zh-SG"] });
  ok(Lang.code() === "zh-CN", "zh-SG -> zh-CN");
}
{
  const Lang = loadLang({ language: "pt-BR", languages: ["pt-BR"] });
  ok(Lang.code() === "pt", "pt-BR -> pt");
}
{
  const Lang = loadLang({ language: "xx-YY", languages: ["xx-YY"] });
  ok(Lang.code() === "en", "unknown -> en");
}
{
  const Lang = loadLang({ language: "en", languages: ["en"] });
  ok(Lang.t("Open", "開啟", "打开") === "Open", "English is the key");
  ok(Lang.t("No such phrase xyz", "甲", "乙") === "No such phrase xyz", "missing falls back to English");
  Lang.adopt({ code: "de", pack: { code: "de", map: {} } });
  Lang.t("MissingKeyForTooling");
  ok(Lang.missing.has("MissingKeyForTooling"), "missing remembered");
  Lang.adopt(null);
  ok(Lang.f("{n} here now", { n: 3 }, "{n} 部在線", "{n} 部在线") === "3 here now", "f fills places");
  ok(Lang.dir() === "ltr", "en ltr");
}

{
  const store = {
    _d: new Map([["eus-lang", "de"]]),
    getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
    setItem(k, v) { this._d.set(k, String(v)); },
    removeItem(k) { this._d.delete(k); },
  };
  const Lang = loadLang({ language: "en", languages: ["en"] }, store);
  ok(Lang.code() === "de", "choice survives restart");
}

{
  const Lang = globalThis.LT.Lang;
  Lang.adopt({ code: "de", sys: { code: "de", map: { Open: "Öffnen", Evil: 12, Html: "<b>x</b>" } } });
  ok(Lang.t("Open", "開啟", "打开") === "Öffnen", "pack text for current language");
  ok(Lang.t("Html") === "<b>x</b>", "pack keeps string values as data");
  Lang.adopt({ code: "de", sys: { code: "de", map: { Evil: 12 } } });
  ok(Lang.t("Evil") === "Evil", "non-string pack values dropped");
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };
const srv = createServer((q, r) => {
  const u = decodeURIComponent(q.url.split("?")[0]);
  const p = join(root, u === "/" ? "index.html" : u);
  if (!p.startsWith(root) || !existsSync(p)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": MIME[p.slice(p.lastIndexOf("."))] || "application/octet-stream" });
  r.end(readFileSync(p));
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const url = "http://127.0.0.1:" + srv.address().port + "/";
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ locale: "en-US" });
  const p = await ctx.newPage();
  await p.goto(url);
  await p.waitForFunction(() => window.LT && LT.Lang && LT.Lang.code);
  await p.evaluate(() => localStorage.setItem("eus-lang", "de"));
  await p.evaluate(() => LT.Lang.use("de"));
  const jsPacks = await p.evaluate(() => [...document.scripts].map((s) => s.src).filter((s) => /\/sys\/lang\/[a-zA-Z-]+\.js/.test(s)));
  ok(jsPacks.length === 0, "no JS language pack scripts executed over HTTP (" + jsPacks.join(",") + ")");
  ok(await p.evaluate(() => LT.Lang.t("Open", "開啟", "打开") + "|" + LT.Lang.t("No such line 7", "無", "无") + "|" + LT.Lang.t("3 here now")).then((x) => /^Öffnen\|No such line 7\|.*3/.test(x) && !/here now/.test(x)), "German is spoken, numbers are put in, an unknown line stays English");
  await p.evaluate(() => LT.Lang.use("fr"));
  const jsonFetches = await p.evaluate(() => performance.getEntriesByType("resource").filter((e) => /\/sys\/lang\/(?!index\.json)[a-z-]+\.json/i.test(e.name)).map((e) => e.name));
  ok(jsonFetches.length <= 2, "only requested JSON language packs fetched (" + jsonFetches.length + ")");

  await p.fill("#q1", "a"); await p.fill("#q2", "b"); await p.fill("#q3", "c");
  await p.click("#go");
  for (let i = 0; i < 40; i++) {
    if (await p.evaluate(() => !!window.kernel && document.getElementById("gate").style.display === "none").catch(() => false)) break;
    const c = p.locator(".lt-ui-mask button[data-a=cancel], .lt-ui-box button[data-a=cancel], #inj-skip").first();
    if (await c.count() && await c.isVisible().catch(() => false)) await c.click().catch(() => {});
    await p.waitForTimeout(250);
  }
  await p.waitForFunction(() => window.kernel && window.kernel.id, null, { timeout: 60000 });
  const g = await p.evaluate(async () => {
    await kernel.call("lang.set", "ja");
    const got = await kernel.call("lang.get");
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:0;top:0;width:200px;height:120px";
    document.body.appendChild(box);
    const src = "window.__bootCount = (window.__bootCount || 0) + 1; const paint = () => { container.textContent = (LT.Lang ? LT.Lang.t('Open','開啟','打开') : 'no-lang') + '|' + window.__bootCount; }; paint(); window.addEventListener('lt-lang', paint);";
    await LT.Sandbox.mount(kernel, { path: ["hub", "engine", "editor"], container: box, src, target: ["hub"] });
    window.__guestBox = box;
    return { got, code: LT.Lang.code() };
  }).catch((e) => ({ err: String(e.message || e) }));
  ok(g && g.got === "ja", "lang.get after lang.set (" + JSON.stringify(g) + ")");
  let guestText = "";
  for (const f of p.frames()) {
    if (f === p.mainFrame()) continue;
    guestText = await f.locator("body").innerText().catch(() => "");
    if (guestText) break;
  }
  ok(/開く\|1/.test(guestText), "guest frame gets system language (" + guestText + ")");
  // Live update: offer an app-specific .lang/ja.json for editor — guest updates WITHOUT restarting (bootCount stays 1)!
  await p.evaluate(() => kernel.call("lang.offer", { path: ["hub", "engine", "editor"], lang: "ja", strings: { Open: "エディタを開く" } }));
  await p.waitForTimeout(300);
  let guestText2 = "";
  for (const f of p.frames()) {
    if (f === p.mainFrame()) continue;
    guestText2 = await f.locator("body").innerText().catch(() => "");
    if (guestText2) break;
  }
  ok(guestText2.trim() === "エディタを開く|1", "app .lang/ update appears live in guest without restarting (" + guestText2 + ")");

  const fileUrl = pathToFileURL(join(root, "index.html")).href;
  const fp = await ctx.newPage();
  await fp.goto(fileUrl);
  await fp.waitForFunction(() => window.LT && LT.Lang, null, { timeout: 20000 }).catch(() => {});
  const fileOk = await fp.evaluate(async () => {
    if (!LT.Lang) return { err: "no Lang" };
    await LT.Lang.use("es");
    return { code: LT.Lang.code(), open: LT.Lang.t("Open", "開啟", "打开"), scripts: [...document.scripts].map((s) => s.src).filter((s) => /lang/.test(s)) };
  }).catch((e) => ({ err: String(e.message || e) }));
  ok(fileOk && fileOk.code === "es" && fileOk.open === "Abrir", "file:// path loads its pack (" + JSON.stringify(fileOk) + ")");
  await ctx.close();
} catch (e) {
  fail++;
  console.error("FAIL", e.message);
}
await browser.close();
srv.close();
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
