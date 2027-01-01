// node test/lock-panel.mjs - the real shell: setting, changing, moving and taking away the security password
// without ever asking for the current three answers (once unlocked, the key is already in hand);
// an app may open the panel but learns and presses nothing.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { spawn } from "child_process";
import { createServer } from "net";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = await new Promise((resolve, reject) => { const s = createServer(); s.once("error", reject); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const base = "http://127.0.0.1:" + PORT + "/";
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const srv = spawn(process.execPath, [join(root, "scripts/launch.mjs"), "--port", String(PORT), "--no-open"], { stdio: "ignore" }); let b;
try {
  for (let i = 0; i < 60; i++) { if (await fetch(base).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
  b = await chromium.launch(); const p = await (await b.newContext({ locale: "zh-TW", viewport: { width: 390, height: 844 } })).newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(base); await p.waitForSelector("#q1"); for (const [k, v] of [["#q1", "red"], ["#q2", "blue"], ["#q3", "green"], ["#tid", "up@x"]]) await p.fill(k, v); await p.click("#go");
  await p.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 }); await p.waitForTimeout(900);
  for (let i = 0; i < 4; i++) { const c = p.locator("button").filter({ hasText: /^\s*(取消|Cancel)\s*$/ }).last(); if (!(await c.count())) break; await c.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(200); }
  const st = () => p.evaluate(() => window.kernel.call("lock.status", {})), pan = p.locator(".lt-rel"), fill = async (o) => { for (const [n, v] of Object.entries(o)) await pan.locator("[name=" + n + "]").fill(v); }, go = () => pan.locator("[data-go]").click(), err = async (re) => { for (let i = 0; i < 100; i++) { if (re.test(await pan.locator("[data-err]").innerText().catch(() => ""))) return true; await p.waitForTimeout(100); } return false; }, home = () => pan.locator(".rl-set b", { hasText: "安全密碼" }).waitFor({ timeout: 25000 });

  ok(!(await st()).hasL2, "nothing is set to begin with"); await p.evaluate(() => { window.__done = window.kernel.call("lock.open", {}); }); await home(); await p.screenshot({ path: join(tmpdir(), "lock-1.png") }); ok(/登入不需要/.test(await pan.innerText()), "it says first that signing in never needs it");

  // Set: NO current-3-answers fields asked!
  await pan.locator("[data-set]").click();
  ok((await pan.locator("[name=a0]").count()) === 0, "set page never asks for the current three answers");
  await fill({ n1: "short", n2: "short" }); await go(); ok(await err(/再長一點/), "a weak one is refused");
  await fill({ n1: "river-Stone 41 lantern", n2: "river-Stone 41 lantarn" }); await go(); ok(await err(/不一樣/), "and one typed differently");
  await fill({ n2: "river-Stone 41 lantern" }); await p.screenshot({ path: join(tmpdir(), "lock-2.png") }); await go(); await home();
  const s1 = await st(); ok(s1.hasL2 && s1.l2Kind === "password" && s1.state === "active", "then it is set with password only (active pact)"); ok(/已生效/.test(await pan.innerText()), "and says it is in force"); await p.screenshot({ path: join(tmpdir(), "lock-3.png") });

  // Friends who can confirm me: chosen in the system's own list, signed with the password.
  await p.evaluate(async () => { for (const n of ["Ann", "Ben", "Cho"]) { const id = await LT.deriveIdentity([n, n, n], n.toLowerCase() + "@x"); await window.kernel.call("people.set", [id.traceid, id.pubHex, ["friend"]]); } });
  await pan.locator("[data-fr]").click(); const pk = p.locator(".lt-rel").last(); for (const n of ["ann", "ben"]) await pk.locator(".rl-set .rl-r", { hasText: n }).first().click(); await pk.locator(".rl-ft button").click(); await pan.locator("[name=old]").waitFor(); await fill({ old: "river-Stone 41 lantern" }); await p.screenshot({ path: join(tmpdir(), "lock-f1.png") }); await go(); await home();
  const pals = async () => p.evaluate(async () => (await window.kernel.call("lock.view", {})).who.filter((x) => x.kind === "friend").map((x) => x.name).sort().join()); ok(await pals() === "ann,ben" && /ann/.test(await pan.innerText()), "two friends may confirm me, said in the sentence"); await p.screenshot({ path: join(tmpdir(), "lock-f2.png") });
  await pan.locator("[data-mv]").click(); await pan.locator("[data-nx]").click(); await pan.locator("[data-lost]").click(); await pan.locator("[name=n1]").waitFor(); ok((await pan.locator("[name=old]").count()) === 0 && /2 位/.test(await pan.innerText()), "forgotten: a new one is set, and friends are asked"); await p.screenshot({ path: join(tmpdir(), "lock-f3.png") }); await pan.locator("[data-a=back]").click(); await home();

  // Change: asks ONLY current security password + new security password (no current 3 answers!)
  await pan.locator("[data-ch]").click();
  ok((await pan.locator("[name=a0]").count()) === 0, "change page never asks for the current three answers");
  await fill({ old: "not this one at all", n1: "Harbour_light 77 morning", n2: "Harbour_light 77 morning" }); await go(); ok(await err(/安全密碼不對/), "changing it needs the one before");
  await fill({ old: "river-Stone 41 lantern" }); await go(); await home(); const s2 = await st(); ok(s2.state === "active" && s2.headId !== s1.headId && s2.pactId === s1.pactId, "changing amends the same promise to a new head"); ok(await pals() === "ann,ben", "and the friends stay");

  // Move: asks ONLY current security password + NEW three answers (no current 3 answers; keeps same-answers check!)
  const oldPub = await p.evaluate(() => window.kernel.id.pubHex); await p.evaluate(async () => { const k = window.kernel; await k.db.writeJSON([...k.trust.profileHome(), "note.json"], { hello: "mine" }); await k.call("shell.open", [["hub", "worldtalk"], {}]); });
  await pan.locator("[data-mv]").click(); await pan.locator("[data-nx]").waitFor({ timeout: 15000 }); await p.screenshot({ path: join(tmpdir(), "lock-4.png") }); const pl = await pan.innerText(); ok(/即時生效/.test(pl) && /沒勾選的會登出/.test(pl) && /這部/.test(pl), "it says what happens by itself, who helps and which device is this one");
  await pan.locator("[data-nx]").click();
  ok((await pan.locator("[name=a0]").count()) === 0, "move page never asks for the current three answers");
  await fill({ old: "Harbour_light 77 morning", b0: "red", b1: "blue", b2: "green", b3: "green" }); await go(); ok(await err(/和舊的一樣/), "the same new answers are refused");
  await fill({ b0: "moss", b1: "harbour", b2: "Tin whistle 9", b3: "Tin whistle 9" }); await p.screenshot({ path: join(tmpdir(), "lock-5.png"), fullPage: true }); await go(); await pan.locator("b", { hasText: "已換鎖" }).waitFor({ timeout: 90000 }); await p.screenshot({ path: join(tmpdir(), "lock-6.png") });
  const nw = await p.evaluate(async () => { const k = window.kernel, w = await LT.deriveFor(["moss", "harbour", "Tin whistle 9"], k.id.traceid, (x) => x.pubHex === k.id.pubHex); return { me: k.id.pubHex, want: w ? w.pubHex : "", note: await k.db.resolveJSON([...k.trust.profileHome(), "note.json"]).catch(() => null), tabs: [...document.querySelectorAll(".sh-tab")].map((x) => x.title).join(" "), l2: (await k.call("lock.status", {})).hasL2 }; });
  ok(nw.me === nw.want && nw.me !== oldPub, "the new answers are me now"); ok(nw.note && nw.note.hello === "mine" && nw.l2, "my things and the security password came along"); ok(/worldtalk/.test(nw.tabs), "and nothing I had open was closed: " + nw.tabs); await pan.locator("[data-a=x]").click(); await p.waitForTimeout(500);

  await p.reload(); await p.waitForFunction(() => document.querySelector("#q1") || (window.kernel && window.kernel.id), null, { timeout: 30000 }); await p.waitForTimeout(2500); if (!(await p.evaluate(() => !!(window.kernel && window.kernel.id)))) { for (const [s, v] of [["#q1", "moss"], ["#q2", "harbour"], ["#q3", "Tin whistle 9"], ["#tid", "up@x"]]) await p.fill(s, v).catch(() => {}); await p.click("#go").catch(() => {}); } await p.waitForFunction(() => window.kernel && window.kernel.id, null, { timeout: 60000 }); ok(await p.evaluate((x) => window.kernel.id.pubHex === x, nw.want), "coming back, it is the new one that signs in");

  // Remove & Set again: asks ONLY security password (no current 3 answers!)
  await p.evaluate(() => { window.__done = window.kernel.call("lock.open", {}); }); await home();
  await pan.locator("[data-rm]").click();
  ok((await pan.locator("[name=a0]").count()) === 0, "remove page never asks for the current three answers");
  await fill({ old: "Harbour_light 77 morning" }); await go(); await pan.locator("[data-set]").waitFor({ timeout: 25000 }); ok(!(await st()).hasL2, "taken away with security password only");
  await pan.locator("[data-set]").click(); await fill({ n1: "Second_lantern 52 ferry", n2: "Second_lantern 52 ferry" }); await go(); await home(); const s3 = await st(); ok(s3.hasL2 && s3.state === "active" && !s3.dispute, "set again after that, it really is set");
  ok(await p.evaluate(() => ![...document.querySelectorAll(".lt-rel input")].some((i) => i.value)), "nothing typed is left on the page"); await pan.locator("[data-a=x]").click(); ok((await p.evaluate(() => window.__done)).changed === true, "the opener learns only that something changed");
  const app = await p.evaluate(async () => { const a = { path: ["hub", "third", "x"], key: "hub/third/x", name: "x" }, out = {}; for (const c of ["view", "write", "cases", "sign", "status", "makeKeyFile", "move.plan", "move.start", "confirmDevice"]) out[c] = await LT.Gate.exec(window.kernel, a, "call", ["lock." + c, {}]).then(() => "done", () => "refused"); return out; }); ok(Object.values(app).every((x) => x === "refused"), "an app can press none of it"); ok(!errs.length, "no page errors " + errs.slice(0, 2).join(" | "));
} catch (e) { fail++; console.log("FAIL exception", e.message.slice(0, 500)); } finally { if (b) await b.close(); srv.kill(); }
console.log(pass + " passed, " + fail + " failed"); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
