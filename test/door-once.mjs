// node test/door-once.mjs - coming back opens by itself; pressing the door meanwhile must not start a second desk that
// wipes what was just opened.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { spawn } from "child_process";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), PORT = 17869, base = "http://127.0.0.1:" + PORT + "/";
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const srv = spawn(process.execPath, [join(root, "scripts/launch.mjs"), "--port", String(PORT), "--no-open"], { stdio: "ignore" }); let b;
try {
  for (let i = 0; i < 60; i++) { if (await fetch(base).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
  b = await chromium.launch(); const p = await (await b.newContext({ locale: "zh-TW", viewport: { width: 1000, height: 700 } })).newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(base); await p.waitForSelector("#q1"); for (const [k, v] of [["#q1", "red"], ["#q2", "blue"], ["#q3", "green"], ["#tid", "up@x"]]) await p.fill(k, v); await p.click("#go");
  await p.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 }); await p.waitForTimeout(900);
  for (let i = 0; i < 4; i++) { const c = p.locator("button").filter({ hasText: /^\s*(取消|Cancel)\s*$/ }).last(); if (!(await c.count())) break; await c.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(200); }
  let boots = 0; p.on("console", (m) => { if (/lt\.help/.test(m.text())) boots++; }); let blank = 0, twice = 0;
  for (let n = 0; n < 6; n++) { boots = 0; await p.reload({ waitUntil: "domcontentloaded" }); await p.locator("#go").waitFor({ state: "attached" }); for (let j = 0; j < 12 && !(await p.evaluate(() => !!(window.kernel && window.kernel.id))); j++) { await p.evaluate(() => document.getElementById("go").click()); await p.waitForTimeout(60); }
    await p.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 30000 }); await p.evaluate(() => window.kernel.call("shell.open", [["hub", "worldtalk"], {}])); await p.waitForTimeout(2500); if (boots !== 1) twice++; if (!(await p.locator('.sh-tab[title="/hub/worldtalk"]').count())) blank++; }
  ok(!twice, "one desk however often the door is pressed: " + twice + "/6 started twice"); ok(!blank, "and what was opened stays open: " + blank + "/6 lost"); ok(!errs.length, "no page errors " + errs.slice(0, 2).join(" | "));
} catch (e) { fail++; console.log("FAIL exception", e.message.slice(0, 400)); } finally { if (b) await b.close(); srv.kill(); }
console.log(pass + " passed, " + fail + " failed"); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
