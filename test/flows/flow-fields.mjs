// node test/flows/flow-fields.mjs — every other screen that asks for something starts from what this device has seen: the terminal, Hub, Market,
// Files and an agent ask the same questions as the round table, and keep no list of their own.
import { startRig } from "./helper.mjs";
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const rig = await startRig("fields", { count: 1, basePort: 18510, sigPort: 14071 }), [A] = rig.nodes, P = A.page; P.on("pageerror", (e) => { fail++; console.log("FAIL page error " + e.message.slice(0, 300)); });
const open = (p, t) => P.evaluate(([p2, t2]) => window.kernel.call("shell.open", [p2, t2]), [p, t || {}]);
const step = async (n, fn) => { try { await fn(); } catch (e) { fail++; console.log("FAIL " + n + ": " + e.message.slice(0, 400)); await rig.shot(P, "x-" + n).catch(() => {}); } };
try {
  await rig.signIn(A, { q1: "fields a", q2: "fields b", q3: "fields c", tid: "alice-fd" }); await P.evaluate(() => window.kernel.call("lang.set", "zh-TW")); await P.waitForTimeout(400);
  await P.evaluate(async () => {
    const k = window.kernel, Z = (i) => ["hub", "flat", "room" + i, "lamp"]; k.svc("glow", { dim: () => true }); for (const i of [1, 2]) await k.db.writeJSON(Z(i), { on: false }, { kind: "lamp", name: "房間 " + i + " 的燈" }); for (let i = 0; i < 3; i++) await k.call("glow.dim", { path: Z(1), to: 40 });
    await k.call("market.post", { side: "offer", kind: "goods", title: "舊書", text: "一箱", price: { amt: 30, cur: "TWD" }, cond: "refurb", cat: "books" });
    const ws = ["activity", k.id.traceid, k.id.pubHex, "work"], src = "container.textContent = 'v1';"; await k.db.writeText([...ws, "clock.js"], src, { kind: "file" }); await k.db.writeText(["hub", "clock"], src, { kind: "app", name: "大鐘", version: "1.0.0" }); await k.install({ path: ["hub", "clock"], name: "大鐘" });
  });
  await step("ops", async () => {
    await open(["hub", "engine", "ops"]); const f = await rig.waitAppFrame(P, "#o-root", 20000), i = f.locator("#o-in"); await i.fill("/hub/flat/room2/lamp"); await i.dispatchEvent("input"); await P.waitForTimeout(900); await rig.shot(P, "1-ops");
    const hit = f.locator("button", { hasText: "glow.dim" }).first(); ok(await hit.count() === 1, "an address in the terminal says what can be done there"); await hit.click(); await P.waitForTimeout(300); const v = await i.inputValue(); ok(/^call glow\.dim .*room2.*lamp/.test(v), "and writes the command, already pointed at it: " + v);
  });
  await step("market", async () => {
    await open(["hub", "poc", "market"]); const f = await rig.waitAppFrame(P, ".mk-top, [data-tab]", 25000); await P.waitForTimeout(900); await f.locator(".mk-nav button", { hasText: /賣|出售|刊登|Sell/ }).first().click(); await f.locator("#mk-dc").waitFor({ timeout: 8000 }); await rig.shot(P, "2-market");
    const d = await f.evaluate(() => [document.querySelector("#mk-dc").value, (document.querySelector("[data-cond].on") || {}).dataset?.cond, document.querySelector("#mk-dc").options.length]); ok(d[0] === "TWD" && d[1] === "refurb" && d[2] >= 7, "a new listing starts from my last one: " + d);
  });
  await step("files", async () => {
    await open(["hub", "engine", "filer"], { start: ["hub", "flat"] }); const f = await rig.waitAppFrame(P, "#fx-main", 20000); await P.waitForTimeout(700); const b = f.locator("#fx-add, [data-a=new], button[title*='新增'], button:has-text('新增')").first(); await b.click(); await f.locator("#fx-new-open").waitFor({ state: "attached", timeout: 8000 }); await P.waitForTimeout(900); await rig.shot(P, "3-files");
    const o = await f.locator("#fx-new-open option").allTextContents(); ok(o.length > 2 && /·/.test(o[0]), "who can open it is asked of the system: " + o.join(" | "));
  });
  await step("hub", async () => {
    await open(["hub", "hub"]); const f = await rig.waitAppFrame(P, "#hb-tabs", 25000); await P.waitForTimeout(900); await f.locator("[data-tab=publish]").click(); await f.locator("[data-src]").first().waitFor({ timeout: 10000 }); await f.locator("[data-src]", { hasText: "clock.js" }).first().click(); await P.waitForTimeout(900); await rig.shot(P, "4-hub");
    const t = await f.evaluate(() => { const s = document.querySelector("[data-f=target]"); return s ? [s.selectedOptions[0].textContent, document.querySelector("[data-f=version]").value, document.querySelector("[data-f=name]").value] : null; }); ok(t && t[0] === "大鐘" && t[1] === "1.0.1", "a file named like a program here is its next version, by name: " + JSON.stringify(t));
  });
  await step("agent", async () => {
    const r = await P.evaluate(async () => { const src = await window.kernel.db.resolveText(["hub", "engine", "mi"]), g = await LT.Gate.exec(window.kernel, { path: ["hub", "mi", "helper"], name: "helper", key: "hub/mi/helper" }, "call", ["able.at", { path: ["hub", "flat", "room2", "lamp"] }]); return [/eus_can/.test(src || ""), g.acts.some((a) => a.op === "glow.dim"), JSON.stringify(g.acts.find((a) => a.op === "glow.dim").params)]; }); ok(r[0] && r[1] && r[2] === "{}", "an agent asks the same question, and is not told my habits");
  });
} finally { await rig.close(); }
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
