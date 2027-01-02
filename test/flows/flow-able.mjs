// node test/flows/flow-able.mjs — a person proposes on a thing of an unknown program; the system hands over what can be done; it is decided and done.
import { startRig } from "./helper.mjs";
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const rig = await startRig("able", { count: 1, basePort: 18390, sigPort: 13993 }), [A] = rig.nodes, P = A.page; P.on("pageerror", (e) => { fail++; console.log("FAIL page error " + e.message.slice(0, 300)); });
try {
  await rig.signIn(A, { q1: "able a", q2: "able b", q3: "able c", tid: "alice-able" }); await P.evaluate(() => window.kernel.call("lang.set", "zh-TW")); await P.waitForTimeout(400);
  const at = await P.evaluate(async () => { const k = window.kernel, Z = (i) => ["hub", "house", "lights", "room" + i, "lamp"]; window.__did = []; k.svc("lights", { dim: (p) => { window.__did.push(p); return true; } });
    for (let i = 1; i <= 3; i++) await k.db.writeJSON(Z(i), { on: false, level: 20 * i, scene: i % 2 ? "read" : "rest" }, { kind: "lamp", name: "客廳燈 " + i }); for (let i = 0; i < 3; i++) await k.call("lights.dim", { room: "room1", to: 40 }); return Z(3); });
  await P.evaluate((p) => window.kernel.call("shell.open", [["hub", "consense"], { cmd: "table", arg: { path: p, title: "晚上要不要調暗？" } }]), at); const f = await rig.waitAppFrame(P, "[data-do] [data-da]", 20000); await P.waitForTimeout(700); await rig.shot(P, "1-offered");
  const chips = await f.locator("[data-do] [data-da]").allInnerTexts(); ok(chips.some((c) => /lights · dim/.test(c)) && chips.some((c) => /^on/.test(c)), "offered for a lamp nobody described: " + chips.join(" | "));
  await f.locator("[data-do] [data-da]", { hasText: "lights · dim" }).click(); await P.waitForTimeout(300); ok(await f.locator("[data-dv='room']").inputValue() === "room3", "already pointed at this lamp"); await f.locator("[data-dv='to']").fill("15"); await f.locator("[data-dv='to']").blur(); await rig.shot(P, "2-filled");
  await f.locator("[data-more]").click(); await f.locator("[name=exact]").fill("1"); await P.waitForTimeout(200);
  await f.locator("form.rn button[type=submit], form.rn [data-go]").first().click(); await P.waitForTimeout(1500); await rig.shot(P, "3-open"); ok(/lights\.dim/.test(await f.locator(".rt-dd").innerText()) && /15/.test(await f.locator(".rt-dd").innerText()), "whoever votes sees what it will do: " + (await f.locator(".rt-dd").innerText()).replace(/\s+/g, " ")); await f.locator(".rt-do [data-act='0']").click(); for (let i = 0; i < 6; i++) { await P.waitForTimeout(500); await rig.clearMasks(P, f, "do"); if (await P.evaluate(() => window.__did.length > 3)) break; }
  const did = await P.evaluate(() => window.__did.at(-1)); await rig.shot(P, "4-done"); ok(did && did.room === "room3" && did.to === 15, "decided, and done: " + JSON.stringify(did));
} catch (e) { fail++; console.log("FAIL " + e.message.slice(0, 500)); await rig.shot(P, "x").catch(() => {}); } finally { await rig.close(); }
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
