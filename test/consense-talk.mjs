// node test/consense-talk.mjs — what a person can do with one message and one group, by hand.
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { openConsense } from "./consense-mock.mjs";
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };
const browser = await chromium.launch();
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true }), errs = [];
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  await openConsense(p, { target: { tab: "people" } });
  const last = (n) => p.evaluate((n) => { const c = window.__S.calls.filter((x) => x[0] === n); return c.length ? c[c.length - 1][1] : null; }, n);
  const act = async (sel, d) => { await p.click(sel, { button: "right" }); await p.click(`[data-d=${d}]`); };
  const openTalk = async () => {
    if (!(await p.locator("[data-e=say]").locator("visible=true").count())) {
      const bar = p.locator(".pp-last").locator("visible=true");
      if (await bar.count()) await bar.click();
    }
    await p.waitForSelector("[data-e=say]");
  };
  await p.evaluate(() => { window.__S.link.people[5].blocked = true; window.__S.fire(); });
  await p.waitForTimeout(350);
  await p.waitForSelector(".pp-row");
  const name = await p.evaluate(() => window.__S.link.people[5].name), total = await p.evaluate(() => window.__S.link.people.length);
  ok(!(await p.locator(".pp-rows").innerText()).includes(name) && (await p.locator(".cs-chip[data-c]").first().innerText()).includes(String(total - 1)), "someone hidden is out of the list and its count");
  await p.fill("[data-e=find]", name); await p.waitForTimeout(200);
  ok((await p.locator(".pp-rows").innerText()).includes(name), "and still found by name");
  await p.fill("[data-e=find]", ""); await p.waitForTimeout(200);

  const k = await p.locator(".pp-row").nth(1).getAttribute("data-k");
  await p.locator(".pp-row").nth(1).click();
  await openTalk();
  await p.waitForSelector(".pp-m.in");
  const first = await p.locator(".pp-m.in").first().getAttribute("data-m");
  await act(".pp-m.in >> nth=0", "reply"); ok(await p.isVisible("[data-e=re]"), "reply shows what is answered");
  await p.fill("[data-e=say]", "<b>yes</b>"); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
  const s = await last("link.send"); ok(s.k === k && s.b.re.id === first && s.b.text === "<b>yes</b>", "reply carries the message it answers");
  ok(!(await p.isVisible("[data-e=re]")) && await p.locator(".pp-m .q").count() === 1 && await p.locator(".pp-m b").count() === 0, "the quote is drawn, the text is escaped");
  await act(".pp-m.in >> nth=0", "forward"); await p.click("[data-h2='0']"); await p.waitForTimeout(100);
  const f = await last("link.forward"); ok(f.k === k && f.id === first && f.to !== k, "pass on goes to the chosen person");
  await act(".pp-m.in >> nth=0", "hide"); await p.waitForTimeout(150);
  ok((await last("link.hide")).id === first && await p.locator(`[data-m="${first}"]`).count() === 0, "hide takes it off my side");
  await p.click("[data-a=info]"); await p.fill("[data-n] input", "Skipper"); await p.click("[data-n] button"); await p.waitForTimeout(200);
  ok((await last("link.alias")).name === "Skipper", "my own name for someone");

  await openConsense(p, { target: { tab: "people" } }); await p.fill("[data-e=find]", "Harbour"); await p.waitForTimeout(200); await p.click(".pp-row");
  await openTalk();
  await p.click("[data-a=info]");
  await p.fill("[data-n] input", "Night crew"); await p.click("[data-n] button"); await p.waitForTimeout(200); ok((await last("link.edit")).e.name === "Night crew", "rename a group");
  await p.locator("[data-rm]").first().click(); await p.waitForTimeout(150); ok((await last("link.edit")).e.remove.length === 1, "remove one member");
  await p.click("[data-add]"); await p.click("[data-h2='0']"); await p.waitForTimeout(150); ok((await last("link.edit")).e.add.length === 1, "add one member");
  await p.click(".pp-leave"); await p.waitForTimeout(100); ok(!(await last("link.leaveGroup")), "a tap does not leave");
  const b = await p.locator(".pp-leave").boundingBox(); await p.mouse.move(b.x + 40, b.y + 20); await p.mouse.down(); await p.waitForTimeout(800); await p.mouse.up();
  ok(await last("link.leaveGroup") === "g1" && await p.isVisible("[data-e=find]"), "holding leaves and returns to the list");
  ok(!errs.length, "no page errors " + errs.join(" | "));
  if (errs.length) console.error("console errors:", errs.join(" | "));
} catch (e) { fail++; console.error("FAIL:", e.message); } finally { await browser.close(); }
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
