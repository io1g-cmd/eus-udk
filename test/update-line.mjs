// node test/update-line.mjs — the real shell in Chromium: an outdated program opens at once with a small
// line over it; "get it now" fetches first, the new version opens, and "not now" stays away.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { spawn } from "child_process";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), PORT = 17861, base = "http://127.0.0.1:" + PORT + "/";
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const srv = spawn(process.execPath, [join(root, "scripts/launch.mjs"), "--port", String(PORT), "--no-open"], { stdio: "ignore" }); let b;
try {
  for (let i = 0; i < 60; i++) { if (await fetch(base).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
  b = await chromium.launch(); const p = await (await b.newContext({ locale: "zh-TW", viewport: { width: 1000, height: 700 } })).newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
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
    await me.call("shell.open", [["hub", "harbour"]]);
  });
  const text = async () => { for (const f of p.frames()) { const t = await f.evaluate(() => (document.querySelector("#lt-app") || {}).innerText || "").catch(() => ""); if (/^\d$/.test(t.trim())) return t.trim(); } return ""; }, shows = async (v) => { for (let i = 0; i < 60; i++) { if (await text() === v) return true; await p.waitForTimeout(100); } return false; };
  ok(await shows("1"), "version 1 runs"); ok(await p.locator(".sh-up").count() === 0, "nothing is shown when it is current");
  const close = async () => { await p.locator(".sh-tab[title=\"/hub/harbour\"]").click({ button: "right" }); await p.locator(".sh-ctx [data-a=x]").click(); await p.waitForTimeout(300); };
  await close();
  await p.evaluate(async () => { for (const [v, c] of [["2", "#8f3560"], ["3", "#5f8f35"], ["4", "#2d7d6f"]]) await window.__pub(["hub", "harbour"], window.__src(v, c), { kind: "app", name: "Harbour", version: v + ".0", size: 60, notes: v === "4" ? "夜間燈塔與新碼頭" : "" }, true); await window.kernel.call("pkg.updates", { path: ["hub", "harbour"] }); await new Promise((r) => setTimeout(r, 60)); });
  await p.evaluate(() => window.kernel.call("shell.open", [["hub", "harbour"]]));
  ok(await shows("1"), "an outdated program still opens at once"); await p.locator(".sh-up").waitFor({ timeout: 6000 }).catch(() => {});
  ok((await p.locator(".sh-up b").textContent().catch(() => "")) === "1.0 → 4.0", "the line says from which to which, straight to the newest"); await p.waitForTimeout(350); await p.screenshot({ path: join(tmpdir(), "update-line-1.png") });
  await p.locator(".sh-up [data-u=go]").click(); await p.waitForTimeout(300); ok(await text() === "1", "asking for it does not interrupt while it is still on its way");
  await p.evaluate(async () => { const me = window.kernel; for (const x of window.__held) await me.blobs.put(x); await me.call("pkg.updates", { path: ["hub", "harbour"] }); });
  for (let i = 0; i < 30 && await text() !== "4"; i++) { const g = p.locator(".sh-up [data-u=go]"); if (await g.count() && await g.isEnabled().catch(() => false)) await g.click().catch(() => {}); await p.waitForTimeout(200); }
  ok(await shows("4"), "then the new version opens"); await p.waitForTimeout(500); ok(await p.locator(".sh-up").count() === 0, "and the line is gone"); await p.screenshot({ path: join(tmpdir(), "update-line-2.png") });
  await close(); await p.evaluate(async () => { window.__held = []; await window.__pub(["hub", "harbour"], window.__src("5", "#333"), { kind: "app", name: "Harbour", version: "5.0", size: 60 }, true); await window.kernel.call("pkg.updates", { path: ["hub", "harbour"] }); await new Promise((r) => setTimeout(r, 60)); await window.kernel.call("shell.open", [["hub", "harbour"]]); });
  await p.locator(".sh-up").waitFor({ timeout: 6000 }).catch(() => {}); await p.locator(".sh-up [data-u=x]").click().catch(() => {}); await p.waitForTimeout(600); ok(await p.locator(".sh-up").count() === 0 && await text() === "4", "not now closes it and the old one keeps running");
  ok(!errs.length, "no page errors " + errs.slice(0, 2).join(" | "));
} catch (e) { fail++; console.log("FAIL exception", e.message.slice(0, 400)); } finally { if (b) await b.close(); srv.kill(); }
console.log(pass + " passed, " + fail + " failed"); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
