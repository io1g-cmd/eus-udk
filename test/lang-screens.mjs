// node test/lang-screens.mjs [codes…] — every language on a small phone in the real page: nothing runs off
// the side, no button loses its text, nothing known is left in English. SHOTS=<dir> keeps pictures.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { createServer } from "http"; import { readFileSync, existsSync, statSync } from "fs"; import { extname, join, dirname } from "path"; import { fileURLToPath } from "url";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" };
const srv = createServer((q, r) => { const u = decodeURIComponent(q.url.split("?")[0]), p = join(root, u === "/" ? "index.html" : u); if (!p.startsWith(root) || !existsSync(p) || statSync(p).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" }); r.end(readFileSync(p)); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r)); const url = "http://127.0.0.1:" + srv.address().port + "/", b = await chromium.launch();
const ALL = ["es", "pt", "fr", "de", "ru", "ar", "hi", "id", "ja", "ko", "vi", "tr"], codes = process.argv.slice(2).length ? process.argv.slice(2) : ALL; let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : fail++; if (!c) console.log("FAIL " + n); };

/** In the page: what sticks out, what is cut inside a control, and which visible text is still a key. */
const look = (map) => {
  const form = (t) => { let i = 0; const k = t.replace(/\d(?:[\d.,]*\d)?[kKMB%]?/g, () => "{" + i++ + "}"); return i ? k : ""; }, has = (k) => k && Object.prototype.hasOwnProperty.call(map, k) && map[k] !== k;
  const W = innerWidth, out = { side: document.documentElement.scrollWidth - W, cut: [], left: [], dir: document.documentElement.dir }, seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(e).visibility !== "hidden"; };
  const scrolls = (e) => { for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowX) && x.scrollWidth > x.clientWidth) return true; return false; };
  const top = document.querySelector(".lt-rel") || document; for (const e of top.querySelectorAll("button,h1,h2,h3,label,.cs-chip,.cs-b")) { if (!seen(e) || !e.textContent.trim()) continue; const r = e.getBoundingClientRect(); if ((r.right > W + 1 || r.left < -1) && !scrolls(e)) out.cut.push("off: " + e.textContent.trim().slice(0, 40)); else if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== "inline") out.cut.push("cut: " + e.textContent.trim().slice(0, 40)); }
  const w = document.createTreeWalker(document.querySelector(".lt-rel") || document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { const t = n.nodeValue.trim(); if (t.length > 2 && n.parentElement && seen(n.parentElement) && !/^(STYLE|SCRIPT)$/.test(n.parentElement.tagName) && (has(t) || has(form(t)))) out.left.push(t); }
  return out;
};
for (const code of codes) {
  const rawPack = JSON.parse(readFileSync(join(root, "sys/lang", code + ".json"), "utf8"));
  const map = (rawPack && rawPack.strings) || rawPack || {};
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, locale: code }), p = await c.newPage(), errs = []; p.on("pageerror", (e) => /regular expression flags/.test(e.message) || errs.push(e.message)); let n = 0;
  const check = async (f, name) => { await p.waitForTimeout(350); const r = await f.evaluate(look, map); ok(r.side <= 1, `${code} ${name}: page is ${r.side}px too wide`); ok(!r.cut.length, `${code} ${name}: ${[...new Set(r.cut)].slice(0, 6).join(" | ")}`); ok(!r.left.length, `${code} ${name}: still English: ${[...new Set(r.left)].slice(0, 8).join(" | ")}`); ok((r.dir === "rtl") === (code === "ar"), `${code} ${name}: direction ${r.dir}`); if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${code}-${n++}.png`) }); };
  try {
    await p.goto(url); await p.waitForSelector("#g-once"); await check(p, "entrance"); await p.click("#g-once");
    let cs = null; for (let i = 0; i < 160 && !cs; i++) { const d = p.locator(".lt-ui-mask button[data-a=cancel], .lt-ui-mask button[data-a=no]").first(); if (await d.isVisible().catch(() => false)) await d.click().catch(() => {}); for (const f of p.frames()) if (await f.locator("[data-tab=me]").isVisible().catch(() => false)) cs = f; await p.waitForTimeout(150); }
    if (!cs) throw new Error("ConSense did not open");
    for (const t of ["home", "map", "people", "table", "me"]) { await cs.locator(`[data-tab=${t}]`).click(); await check(cs, t); }
    await cs.locator("[data-r=guide]").click(); await cs.locator(".cs-sheet dt").nth(7).waitFor(); ok(await cs.locator(".cs-sheet dt").first().innerText() === map.Bond, `${code} guide speaks it: ${await cs.locator(".cs-sheet dt").first().innerText()}`); await check(cs, "guide"); await cs.locator(".cs-sheet header button").click();
    // A program signs its words in English and Chinese: anyone else reads known words in their own, the rest in English.
    await p.evaluate(() => kernel.call("matter.raise", [{ kind: "t.x", text: { en: "Zed", "zh-tw": "甲" }, acts: [{ id: "a", label: { en: "Accept", "zh-tw": "接受" } }, { id: "b", label: { en: "Qux", "zh-tw": "乙" } }], weight: 1 }, { at: ["hub", "t"] }])); await cs.locator("[data-tab=home]").click(); await cs.locator(".ca").first().waitFor(); await cs.locator(".ca").first().locator("[data-open]").click(); await cs.locator(".cs-sheet .ca").first().waitFor(); const card = await cs.locator(".cs-sheet .ca").first().innerText(); await cs.locator(".cs-sheet header button").click(); ok(/Zed/.test(card) && /Qux/.test(card) && card.includes(map.Accept || "Accept") && !/[甲乙]/.test(card), `${code} a program's own words: ${card.replace(/\s+/g, " ").slice(0, 90)}`); await cs.locator("[data-tab=me]").click();
    await cs.locator("[data-r=outer]").click(); await cs.waitForSelector("[data-mk]"); await check(cs, "outer");
    for (const [n, o] of [["circles", {}], ["circle", { circle: "friend" }], ["person", { who: { pub: "ab".repeat(32), tid: "p@x" } }]]) { await p.evaluate((o) => { kernel.call("relation.open", o); }, o); await p.locator(".lt-rel .rl-set .rl-r").first().waitFor(); if (n !== "circles") { await p.locator(".lt-rel [data-o]").first().click(); await p.locator(".rl-x").waitFor(); } await check(p, n); await p.locator(".lt-rel [data-a=x]").click(); }
    await p.evaluate(() => { kernel.call("relation.open", { circle: "Own" }); }); await p.locator(".lt-rel [data-rule]").click(); await p.locator(".lt-rel [data-d]").first().waitFor(); await check(p, "rule"); await p.locator(".lt-rel [data-a=x]").click();
    await cs.locator("[data-tab=people]").click(); await cs.locator("[data-sq]").click(); await cs.locator("[data-c]").waitFor(); await check(cs, "square");
    await p.evaluate(() => kernel.call("shell.open", [["hub", "hub"], {}])); let hub = null; for (let i = 0; i < 60 && !hub; i++) { for (const f of p.frames()) if (await f.locator(".hb-tile").first().isVisible().catch(() => false)) hub = f; await p.waitForTimeout(150); }
    if (hub) { await p.waitForTimeout(900); await check(hub, "hub"); } else ok(false, code + " hub did not open");
    ok(!errs.length, code + " page errors " + errs.join(" | "));
  } catch (e) { ok(false, code + " " + e.message.slice(0, 300)); }
  await c.close();
}
await b.close(); srv.close(); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
