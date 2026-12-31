// node test/table-new.mjs - the real shell: starting a vote on one plain form, with my own end time, and a result that
// may also count as one vote in a table above. What the form says is what gets signed.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { spawn } from "child_process";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), PORT = 17865, base = "http://127.0.0.1:" + PORT + "/";
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : fail++; console.log((c ? "ok   " : "FAIL ") + n); };
const srv = spawn(process.execPath, [join(root, "scripts/launch.mjs"), "--port", String(PORT), "--no-open"], { stdio: "ignore" }); let b;
try {
  for (let i = 0; i < 60; i++) { if (await fetch(base).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
  b = await chromium.launch(); const p = await (await b.newContext({ locale: "zh-TW", viewport: { width: 390, height: 844 } })).newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(base); await p.waitForSelector("#q1"); for (const [k, v] of [["#q1", "red"], ["#q2", "blue"], ["#q3", "green"], ["#tid", "up@x"]]) await p.fill(k, v); await p.click("#go");
  await p.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 }); await p.waitForTimeout(900);
  for (let i = 0; i < 4; i++) { const c = p.locator("button").filter({ hasText: /^\s*(取消|Cancel)\s*$/ }).last(); if (!(await c.count())) break; await c.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(200); }
  await p.evaluate(async () => {
    const k = window.kernel; for (const [i, n] of ["ann", "ben", "cat"].entries()) { const id = await LT.deriveIdentity([n, n, n], n + "@t"); await k.call("people.link", [id.traceid, id.pubHex, "family"]); }
    for (const q of [["maple"], ["maple", "yard"]]) await k.call("matter.raise", [{ kind: "table.ask", text: "seed " + q.join("/"), acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: q }]);
    window.__up = await k.call("round.open", { title: "Street budget", at: ["maple"], who: { pubs: [k.id.pubHex] }, rule: { pass: "half", by: "realm" }, seats: [{ at: ["maple", "yard"] }], closes: Date.now() + 9e8, agenda: [] });
    await k.call("shell.open", [["hub", "consense"]]);
  });
  const find = async (sel) => { for (let i = 0; i < 80; i++) { for (const f of p.frames()) if (await f.locator(sel).count().catch(() => 0)) return f; await p.waitForTimeout(150); } throw new Error("not found " + sel); };
  const h = await find("[data-go=table], [data-tab=table], [data-v=table]"); await h.locator("[data-go=table], [data-tab=table], [data-v=table]").first().click(); await h.locator(".rt-add").click(); await h.locator(".rn").waitFor();
  await p.waitForTimeout(700); const go = h.locator(".rn [data-go]"), sum = () => h.locator(".rn [data-sum]").innerText();
  ok(await go.isDisabled(), "nothing to start before there is a question and a place"); await p.screenshot({ path: join(tmpdir(), "table-new-0.png") });
  await h.locator(".rn [name=title]").fill("後院種什麼？"); await h.locator(".rn [data-where] input").fill("/maple/yard"); await p.waitForTimeout(400); await h.locator(".rn [data-where] input").press("Enter"); await p.waitForTimeout(900);
  const fam = h.locator(".rn [data-tag=family]"); if (await fam.count()) await fam.click(); await h.locator(".rn [data-pass=two-thirds]").click(); await p.waitForTimeout(200);
  ok(/4 人可投票，任何一項有 3 票就通過/.test(await h.locator(".rn [data-say-rule]").innerText()), "the rule is said in numbers: " + await h.locator(".rn [data-say-rule]").innerText());
  await h.locator(".rn [data-d=\"0\"]").click(); const till = h.locator(".rn [name=till]"); ok(await till.isVisible(), "my own end time can be typed");
  await till.fill("2020-01-01T10:00"); ok(await go.isDisabled() && /時間已過/.test(await sum()), "a time that has passed cannot start"); const y = new Date().getFullYear() + 1; await till.fill(y + "-03-05T18:30"); ok(/3月5日/.test(await sum()) && /(18:30|06:30)/.test(await sum()) && !/until|ends/.test(await sum()) && await go.isEnabled(), "the end is said as a date: " + await sum());
  await p.screenshot({ path: join(tmpdir(), "table-new-1.png") }); await h.locator(".rn [data-more]").click(); await p.waitForTimeout(200); const up = h.locator(".rn [name=up]"); ok(await up.count() === 1 && /Street budget/.test(await up.innerText()), "a vote open above is offered by its name"); await up.selectOption({ index: 1 }); await p.waitForTimeout(150); await h.locator(".rn [data-pro]").scrollIntoViewIfNeeded(); await p.screenshot({ path: join(tmpdir(), "table-new-2.png") });
  const wide = await h.evaluate(() => [...document.querySelectorAll(".rn, .rn section, .rn-p")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 4).map((e) => (e.className || e.tagName) + ":" + (e.textContent || "").slice(0, 12) + " " + e.scrollWidth + ">" + e.clientWidth)); ok(!wide.length, "nothing runs off a phone screen " + wide.join(" | "));
  console.log("INVALID", await h.evaluate(() => [...document.querySelectorAll(".rn :invalid")].map((x) => x.name + ":" + x.validationMessage).join("|"))); await go.click(); await p.waitForTimeout(500); await p.screenshot({ path: join(tmpdir(), "table-new-y.png") }); await h.locator(".rt-hd h1").waitFor({ timeout: 8000 }).catch(async () => { await p.screenshot({ path: join(tmpdir(), "table-new-x.png") }); for (const f of p.frames()) console.log("SEEN", (await f.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(-400)); }); await p.waitForTimeout(600); await p.screenshot({ path: join(tmpdir(), "table-new-3.png") });
  const got = await p.evaluate(async () => { const l = await window.kernel.call("round.list", { at: ["maple", "yard"] }), r = await window.kernel.call("round.get", { path: l[0].path }); return { closes: r.closes, pass: r.rule.pass, of: r.of, up: r.up, want: window.__up.path }; });
  ok(got.closes === new Date(y + "-03-05T18:30").getTime() && got.pass === "two-thirds" && got.of === 4, "what was signed is what the form said: " + JSON.stringify({ pass: got.pass, of: got.of }));
  ok(got.up && got.up.title === "Street budget" && JSON.stringify(got.up.round) === JSON.stringify(got.want), "and it points at that very table"); ok(!errs.length, "no page errors " + errs.slice(0, 2).join(" | "));
} catch (e) { fail++; console.log("FAIL exception", e.message.slice(0, 500)); } finally { if (b) await b.close(); srv.kill(); }
console.log(pass + " passed, " + fail + " failed"); console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
