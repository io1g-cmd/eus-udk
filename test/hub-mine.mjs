// node test/hub-mine.mjs - the real Hub in the real shell: one page for what is on this device. Install, support, update
// and remove each do one thing; what was done is listed and can be undone; no app acts on its own word.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { spawn } from "child_process";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), PORT = 17863, base = "http://127.0.0.1:" + PORT + "/";
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const srv = spawn(process.execPath, [join(root, "scripts/launch.mjs"), "--port", String(PORT), "--no-open"], { stdio: "ignore" }); let b;
try {
  for (let i = 0; i < 60; i++) { if (await fetch(base).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
  b = await chromium.launch(); const p = await (await b.newContext({ locale: "zh-TW", viewport: { width: 390, height: 844 } })).newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (/^Hub /.test(m.text())) console.log("NOTE", m.text()); });
  await p.goto(base); await p.waitForSelector("#q1"); for (const [k, v] of [["#q1", "red"], ["#q2", "blue"], ["#q3", "green"], ["#tid", "up@x"]]) await p.fill(k, v); await p.click("#go");
  await p.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 }); await p.waitForTimeout(900);
  for (let i = 0; i < 4; i++) { const c = p.locator("button").filter({ hasText: /^\s*(取消|Cancel)\s*$/ }).last(); if (!(await c.count())) break; await c.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(200); }
  await p.evaluate(async () => {
    const boot = async (n) => { const id = await LT.deriveIdentity([n, n, n], n + "@t"), me = window.kernel, k = await LT.Kernel.boot(id); k.port.stop(); try { k.p2p.signal.close(); } catch {} clearInterval(k._gcTimer); window.kernel = me; return k; };
    const me = window.kernel, dev = await boot("ul-dev"), fan = await boot("ul-fan"); window.kernel = me;
    for (const x of [dev, fan]) await me.call("people.link", [x.id.traceid, x.id.pubHex, "friend"]);
    window.__held = [];
    window.__pub = async (path, text, meta, hold) => {
      const c = await dev.db.write(path, LT.U.utf8(text), meta), mb = await dev.blobs.get(c.meta), bb = await dev.blobs.get(c.hash); await fan.blobs.put(mb); await fan.blobs.put(bb); await me.blobs.put(mb); if (hold) window.__held.push(bb); else await me.blobs.put(bb);
      const e = await fan.db.endorse(path, c.hash, c.meta || ""); for (const x of [c, e]) await me.ledger.merge(Object.assign({ path: path.join("\n") }, x)); return c;
    };
    LT.Pkg._setConfig(me, { settleMs: 1, maxCoalesceMs: 2 });
    const src = (v, c) => "container.innerHTML = '<div style=\"height:100%;display:grid;place-items:center;font:700 64px system-ui;color:#fff;background:" + c + "\">" + v + "</div>'";
    window.__src = src; await window.__pub(["hub", "harbour"], src("1", "#35608f"), { kind: "app", name: "Harbour", version: "1.0", size: 60 }); await me.install({ path: ["hub", "harbour"], name: "Harbour" });
      });
  await p.evaluate(async () => {
    const pub = window.__pub, src = window.__src, me = window.kernel;
    await pub(["hub", "lantern"], src("1", "#444"), { kind: "app", name: "Lantern", version: "1.0", size: 60, limits: { deny: ["camera", "geo"] } }); await me.install({ path: ["hub", "lantern"], name: "Lantern" });
    for (const q of [["hub", "harbour"], ["hub", "lantern"]]) { await me.call("shell.open", [q]); await new Promise((r) => setTimeout(r, 1200)); }
    for (const v of ["2", "3", "4"]) await pub(["hub", "harbour"], src(v, "#2d7d6f"), { kind: "app", name: "Harbour", version: v + ".0", size: 60, notes: v === "4" ? "夜間燈塔與新碼頭" : "" }, true);
    await pub(["hub", "lantern"], src("2", "#555"), { kind: "app", name: "Lantern", version: "2.0", size: 60, notes: "掃描門牌" }, false);
    for (const q of [["hub", "harbour"], ["hub", "lantern"]]) await me.call("pkg.updates", { path: q });
    await new Promise((r) => setTimeout(r, 80)); await me.call("shell.open", [["hub", "hub"]]);
  });
  const hub = async () => { for (let i = 0; i < 80; i++) { for (const f of p.frames()) if (await f.locator(".hb-tabs [data-tab=updates]").count().catch(() => 0)) return f; await p.waitForTimeout(150); } throw new Error("no Hub"); };
  const h = await hub(); await h.locator("[data-tab=installed]").click(); await h.locator(".hb-seg").waitFor({ timeout: 15000 }); await h.locator(".hb-up").first().waitFor({ timeout: 8000 }).catch(() => {}); await p.waitForTimeout(500);
  const until = async (fn, ms = 9000) => { for (let i = 0; i < ms / 100; i++) { if (await fn().catch(() => false)) return true; await p.waitForTimeout(100); } return false; };
  const all = (await h.locator(".hb-up").allInnerTexts()).filter((x) => /→/.test(x)); ok(all.length === 2, "what is behind comes in one list: " + JSON.stringify(all).slice(0, 220));
  const harbour = h.locator(".hb-up", { hasText: "Harbour" }), lantern = h.locator(".hb-up", { hasText: "Lantern" });
  ok(/v1\.0 → v4\.0/.test(await harbour.innerText().catch(() => "")) && (await harbour.locator(".prog i").innerText().catch(() => "")) === "3", "straight to the newest, with how many behind");
  ok(/要更多權限/.test(await lantern.innerText().catch(() => "")) && /查看/.test(await lantern.innerText().catch(() => "")) && (await h.locator(".hb-up").first().innerText()).includes("Lantern"), "one that asks for more comes first and says so");
  ok(await h.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".hb-up")].every((e) => e.scrollWidth <= e.clientWidth + 1)), "nothing runs off a phone screen"); await p.screenshot({ path: join(tmpdir(), "hub-mine-1.png") });
  await h.locator("[data-uppol=ask]").click(); await p.waitForTimeout(500); ok((await p.evaluate(() => window.kernel.call("pkg.updatePolicy", {}))).default === "ask" && await h.locator("[data-uppol=ask].on").count() === 1, "one press sets how this device updates"); await h.locator("[data-uppol=auto]").click(); await p.waitForTimeout(400);
  await harbour.locator("[data-upmore]").click(); await p.waitForTimeout(200); await p.screenshot({ path: join(tmpdir(), "hub-mine-2.png") }); await h.locator(".hb-ctx button", { hasText: "更新: 先問我" }).click(); await p.waitForTimeout(500); ok((await p.evaluate(() => window.kernel.call("pkg.updatePolicy", { path: ["hub", "harbour"] }))).override === "ask" && await until(async () => /先問我/.test(await harbour.innerText())), "one program can differ, and it shows");
  await p.evaluate(async () => { for (const x of window.__held) await window.kernel.blobs.put(x); await window.kernel.call("pkg.updates", { path: ["hub", "harbour"] }); }); await p.waitForTimeout(700); await harbour.locator("[data-upgo]").click().catch(() => {}); await p.waitForTimeout(1200);
  ok(await until(async () => !/→/.test(await harbour.innerText()) && /開啟/.test(await harbour.innerText())) && await p.evaluate(async () => (await window.kernel.db.view(["hub", "harbour"])).verdict.version === undefined && (await window.kernel.call("pkg.updates", { path: ["hub", "harbour"] }))[0].from.version === "4.0"), "after switching the same button opens it");
  // the gate
  const tryApp = (ref, params) => p.evaluate(async ([ref, params]) => { const seen = [], was = LT.ui.confirm; LT.ui.confirm = async (t) => { seen.push(t); return false; }; const app = { path: ["hub", "lantern"], key: "hub/lantern", name: "lantern" }; const r = await LT.Gate.exec(window.kernel, app, "call", [ref, params]).then(() => "done", () => "refused"); LT.ui.confirm = was; return { r, asked: seen.length }; }, [ref, params]);
  for (const [ref, params] of [["pkg.update", { path: ["hub", "lantern"], now: true }], ["pkg.update", { path: ["hub", "lantern"], skip: true }], ["pkg.updatePolicy", { policy: "off" }], ["pkg.updatePolicy", { path: ["hub", "lantern"], clear: true }]]) { const x = await tryApp(ref, params); ok(x.r === "refused" && x.asked === 1, "an app cannot " + ref + " " + Object.keys(params).join("+") + " without the person"); }
  ok((await p.evaluate(() => window.kernel.call("pkg.updatePolicy", {}))).default === "auto" && (await p.evaluate(() => window.kernel.call("pkg.updates", { path: ["hub", "lantern"] })))[0].from.version === "1.0", "and nothing changed");
  await lantern.locator("[data-upgo]").click(); await p.waitForTimeout(500); await p.screenshot({ path: join(tmpdir(), "hub-mine-3.png") }); const said = (await p.locator("body").innerText()) + (await h.locator("body").innerText()); ok(/\+ 相機/.test(said) && /\+ 定位/.test(said) && !/limits:/.test(said), "what it asks for is said in plain words");
  // four things, one meaning each
  const votes = () => p.evaluate(async () => (await window.kernel.ledger.at(["hub", "harbour"])).filter((c) => c.pub === window.kernel.id.pubHex && c.hash).length), more = async (l, w) => { await l.locator("[data-upmore]").click(); await h.locator(".hb-ctx button", { hasText: w }).first().click(); await p.waitForTimeout(700); }, press = async (w) => { for (const f of p.frames()) { const b = f.locator(".lt-ui-mask button").filter({ hasText: w }).last(); if (await b.count().catch(() => 0) && await b.isVisible().catch(() => false)) { await b.click(); return true; } } return false; };
  await press(/^(取消|Cancel)$/); await p.waitForTimeout(400);
  ok(await votes() === 0, "having it is not a vote"); await more(harbour, "公開支持此版"); ok(await until(async () => await votes() === 1 && /已支持/.test(await harbour.innerText())), "supporting is, and it shows");
  await harbour.locator("[data-upmore]").click(); await h.locator(".hb-ctx button", { hasText: "移除" }).first().click(); await p.waitForTimeout(700); await p.screenshot({ path: join(tmpdir(), "hub-mine-4.png") }); ok(await press(/^(確定|OK)$/), "removing says first what it does"); await p.waitForTimeout(1200);
  ok(await until(async () => await harbour.count() === 0) && await votes() === 1, "removed from here, and the public support stays"); await h.locator("[data-log]").click(); await p.waitForTimeout(600); const log = await h.locator(".hb-sheet").innerText(); ok(/已移除/.test(log) && /公開支持/.test(log) && /換了版本|取得新版/.test(log), "what was done is listed: " + log.replace(/\s+/g, " ").slice(0, 200)); await p.screenshot({ path: join(tmpdir(), "hub-mine-5.png") });
  await h.locator(".hb-item", { hasText: "已移除" }).locator("[data-un]").first().click(); await p.waitForTimeout(1500); await h.locator(".hb-sheet [data-x]").click(); await p.waitForTimeout(500); ok(await until(async () => await harbour.count() === 1), "and undone from there");
  await h.locator("[data-set]").click(); await h.locator("[name=downCapBps]").fill("2"); await h.locator("[name=keepOld]").fill("3"); await h.locator("[name=keepOld]").blur(); await h.locator("[data-src=ipfs]").uncheck(); await p.waitForTimeout(500); await p.screenshot({ path: join(tmpdir(), "hub-mine-6.png") });
  const set = await p.evaluate(() => window.kernel.call("pkg.settings", {})); ok(set.downCapBps === 2097152 && set.keepOld === 3 && set.sources.ipfs === false && set.sources.peer !== false, "limits are kept as typed"); await h.locator("[data-gh]").click(); ok(await p.locator(".lt-rel input").waitFor({ timeout: 5000 }).then(() => true, () => false), "GitHub is there, quietly, and the system draws it");
  ok(!errs.length, "no page errors " + errs.slice(0, 2).join(" | "));
} catch (e) { fail++; console.log("FAIL exception", e.message.slice(0, 500)); } finally { if (b) await b.close(); srv.kill(); }
console.log(pass + " passed, " + fail + " failed"); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
