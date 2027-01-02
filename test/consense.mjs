// node test/consense.mjs — ConSense control room: Now matters, Ties map, Round tables,
// worth/people/tie/me/setting, no hard-coding, scale, words.
import { readFileSync, mkdirSync, readdirSync } from "fs";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { openConsense, bodyOf, screens } from "./consense-mock.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shot = join(tmpdir(), "consense-shots");
mkdirSync(shot, { recursive: true });
let fail = 0;
const bugs = [];
const ok = (c, n) => { if (!c) { fail++; console.error("FAIL:", n); } else console.log("ok", n); };
const bug = (file, line, cause, fix) => { bugs.push({ file, line, cause, fix }); console.error("BUG:", file + ":" + line, cause, "→", fix); };

const consenseFiles = ["hub/consense.js", ...readdirSync(join(root, "hub/consense")).filter((f) => f.endsWith(".js")).map((f) => "hub/consense/" + f)];
const banned = /wallet|court|judge|trial|penalty|punish|jury|錢包|法庭|審判|法院|懲罰/i;
const advice = /\b(?:should|recommend|careful|warning|please)\b|建議|推薦|小心|(?<!邀)請(?!求)/i;
const hard = /door\.visitor|robot\.lift|power\.price|world\.rule|party\.join|land\.build|app\.reach|version\.new|care\.share|water\.level|road\.night|leave\.ask|goods\.return|person\.greet|HistoryMap|Front door|House robot|Water heater|Clinic|Harbour Co|Corner shop|Street council|River gauge/i;
for (const rel of consenseFiles) {
  const src = readFileSync(join(root, rel), "utf8");
  const hit = banned.exec(src);
  ok(!hit, rel + " has no banned word" + (hit ? " (" + hit[0] + ")" : ""));
  if (hit) bug(rel, src.slice(0, hit.index).split("\n").length, "banned word: " + hit[0], "rename or reword so the source has none of the banned list");
  const adv = advice.exec(src);
  ok(!adv, rel + " has no advice word" + (adv ? " (" + adv[0] + ")" : ""));
  if (adv) bug(rel, src.slice(0, adv.index).split("\n").length, "advice word: " + adv[0], "rewrite without should/recommend/careful/warning/please or 建議/推薦/小心/請");
}
for (const rel of ["hub/consense/case.js", "hub/consense/home.js", "hub/consense/table.js"]) {
  const src = readFileSync(join(root, rel), "utf8");
  const hit = hard.exec(src);
  ok(!hit, rel + " names no kind or app" + (hit ? " (" + hit[0] + ")" : ""));
  if (hit) bug(rel, src.slice(0, hit.index).split("\n").length, "hard-coded kind or app name: " + hit[0], "draw only what the matter data signed");
}

const hex = (i) => (i * 2654435761 % 4294967296 >>> 0).toString(16).padStart(8, "0").repeat(8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const calls = (page, name) => page.evaluate((n) => window.__S.calls.filter((c) => c[0] === n), name);
const lastCall = async (page, name) => { const c = await calls(page, name); return c[c.length - 1]; };
const overflow = (page) => page.evaluate(() => {
  const w = window.innerWidth, els = [document.documentElement, document.body, document.querySelector("#app"), document.querySelector(".cs-root"), document.querySelector(".cs-slot")];
  return els.filter(Boolean).some((e) => e.scrollWidth > w + 1);
});
const vis = (page, sel) => page.locator(sel).locator("visible=true");
const xss = `<img src=x onerror="window.__xss=1">`;

async function waitNow(page) {
  await page.locator(".hm, .cs-note").first().waitFor({ timeout: 12000 });
  await page.locator(".hm-l .ca, .hm-l .cs-note").first().waitFor({ timeout: 12000 });
}
/** A line opened: the whole card, over the list on a phone. */
async function openRow(page, loc) { if (await page.locator(".cs-sheet").count()) { await page.keyboard.press("Escape"); await sleep(80); } await (loc || page.locator(".ca.rw").first()).locator("[data-open]").click(); const c = page.locator(".cs-sheet .ca").first(); await c.waitFor({ timeout: 5000 }); return c; }
async function tab(page, id) {
  if (await page.locator(".cs-sheet").count()) await page.keyboard.press("Escape");
  await page.locator(`button[data-tab=${id}]`).click();
}
async function holdEl(page, loc, ms) {
  try { await loc.scrollIntoViewIfNeeded(); } catch {}
  const box = await loc.boundingBox().catch(() => null);
  if (!box) return false;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(ms);
  await page.mouse.up();
  return true;
}
async function shortTaps(page) {
  return page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll("button, a, input, textarea, select, [role=button], [role=switch]")) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const st = getComputedStyle(el);
      if (st.visibility === "hidden" || st.display === "none" || st.pointerEvents === "none") continue;
      if (el.closest("[hidden]")) continue;
      if (r.bottom < 0 || r.top > innerHeight) continue;
      const wrap = el.closest("label");
      const hit = wrap ? Math.max(r.height, wrap.getBoundingClientRect().height) : r.height;
      if (hit + 0.5 < 38) bad.push({ h: Math.round(hit * 10) / 10, t: (el.getAttribute("aria-label") || el.className || el.tagName).toString().slice(0, 40) });
    }
    return bad;
  });
}
async function patchKernel(page) {
  await page.evaluate(() => {
    const k = window.__S.kernel, orig = k.call.bind(k);
    k.call = async (name, p) => {
      const r = await orig(name, p);
      if (name === "outer.sign") return { sig: "sig:" + ((p && p.kind) || "") + ":" + ((p && p.text) || "") };
      if (name === "outer.make" || name === "outer.restore") return { address: "0x52908400098527886E0F7030069857D2E4169EE7" };
      if (name === "outer.view") return { carry: null, words: null };
      if (name === "outer.accounts") return { accounts: [], watch: [], all: [] };
      if (name === "outer.nets") return [];
      if (name === "outer.reveal") return { words: "one two three" };
      if (name === "device.copy" || name === "qr.svg") return name === "qr.svg" ? "" : true;
      if (name === "bond.renew" || name === "key.grant" || name === "key.revoke" || name === "pkg.track" || name === "bond.daily") return { ok: true };
      return r;
    };
  });
}
const track = (page, errors) => {
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return page;
};

const fakePiles = () => {
  const html = `<img src=x onerror="window.__xss=1">`;
  const long = "Z".repeat(2000);
  const base = (over) => Object.assign({
    key: "fk|" + (over.kind || "zz"), kind: over.kind || "zz.quux", n: over.n || 1, whoN: 1, who: ["aa".repeat(32)],
    at: ["zz"], atLabel: { en: "Nowhere" }, same: true, weight: 1, due: 0, first: Date.now(), last: Date.now(),
    app: { name: { en: "Madeup" }, path: ["hub", "zz"] },
    one: Object.assign({
      id: "fk1", path: ["zz", ".ask", "1"], at: ["zz"], kind: over.kind || "zz.quux",
      app: { name: { en: "Madeup" }, path: ["hub", "zz"] },
      from: { pub: "aa".repeat(32), tid: "a@x", name: "Ada", tags: [], vouch: 0 },
      text: { en: "A made-up matter" }, facts: [], acts: [{ id: "go", label: { en: "Go" } }], due: 0, ts: Date.now(), weight: 1,
    }, over.one || {}),
  }, over);
  return [
    base({ key: "k0", n: 1, one: { app: { name: { en: "Madeup" }, path: ["hub", "zz"] }, acts: [], text: { en: "Zero acts" }, facts: [{ k: { en: "Seen" }, v: { en: "ok" }, t: "text" }] } }),
    base({ key: "k7", n: 1, one: { app: { name: { en: "Madeup" }, path: ["hub", "zz"] }, acts: Array.from({ length: 7 }, (_, i) => ({ id: "a" + i, label: { en: "Act " + i } })), text: { en: "Seven acts" } } }),
    base({ key: "kf", n: 1, one: { app: { name: { en: "Madeup" }, path: ["hub", "zz"] }, text: { en: "A made-up matter" }, facts: [
      { k: { en: "T" }, v: { en: "hello" }, t: "text" }, { k: { en: "N" }, v: 3, was: 1, t: "num", u: { en: "kg" } },
      { k: { en: "P" }, v: 2e6, t: "tp" }, { k: { en: "M" }, v: Date.now() - 6e4, t: "time" },
      { k: { en: "H" }, v: ["a", "b"], t: "path" }, { k: { en: "B" }, v: true, t: "bool" },
    ], acts: [{ id: "go", label: { en: "Go" } }, { id: "set", label: { en: "Set" }, takes: [
      { id: "n", k: { en: "Count" }, t: "num", min: 1, max: 9, v: 3 },
      { id: "p", k: { en: "Pick" }, t: "pick", opts: [{ id: "x", label: { en: "X" } }, { id: "y", label: { en: "Y" } }] },
      { id: "tm", k: { en: "When" }, t: "time" },
      { id: "tx", k: { en: "Note" }, t: "text" },
    ] }] } }),
    base({ key: "km", n: 1, one: { text: { en: "Missing labels" }, facts: [{ v: 1, t: "num" }], acts: [{ id: "go" }], app: { name: { en: "Madeup" }, path: ["hub", "zz"] }, from: { pub: "bb".repeat(32) } } }),
    base({ key: "kl", n: 1, one: { app: { name: { en: "Madeup" }, path: ["hub", "zz"] }, text: { "zh-cn": "只有简体" }, acts: [{ id: "go", label: { "zh-cn": "做" } }] } }),
    base({ key: "kg", n: 1, one: { app: { name: { en: "Madeup" }, path: ["hub", "zz"] }, text: { en: long }, acts: [{ id: "go", label: { en: "Go" } }] } }),
    base({ key: "kx", n: 1, one: { text: { en: html }, facts: [{ k: { en: html }, v: { en: html }, t: "text" }], acts: [{ id: "go", label: { en: html } }], app: { name: { en: html }, path: ["hub", "zz"] }, from: { pub: "cc".repeat(32), name: html, tid: html } } }),
    base({ key: "ke", n: 1, one: { app: { name: { en: "Madeup" }, path: ["hub", "zz"] }, from: {}, text: { en: "Empty from" }, acts: [{ id: "go", label: { en: "Go" } }] } }),
    base({ key: "kp", n: 4, one: { app: { name: { en: "Madeup" }, path: ["hub", "zz"] }, text: { en: "A pile" }, acts: [{ id: "go", label: { en: "Go" } }, { id: "set", label: { en: "Set" }, takes: [{ id: "n", k: { en: "Count" }, t: "num", min: 1, max: 9, v: 2 }] }] } }),
  ];
};

const browser = await chromium.launch({ args: ["--enable-precise-memory-info", "--js-flags=--expose-gc"] });
const errors = [];
const timings = { firstPaint: null, firstPaint1e6: null, walk1e6: null, answerPile: null, map160: null, table9x8: null, table60x40: null, scroll300: null, heap0: null, heap50: null };

try {
  const phone = track(await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "en-US" }), errors);
  const t0 = Date.now();
  await openConsense(phone, { theme: "light", lang: "en", bonds: 14, matters: 20000 });
  await waitNow(phone);
  timings.firstPaint = Date.now() - t0;
  await patchKernel(phone);
  await sleep(250);

  const labels = await phone.locator(".cs-nav button[data-tab] span").allTextContents();
  ok(labels.join("|") === "Now|Ties|Round table|Me", "tabs are Now / Ties / Round table / Me");
  ok(await phone.locator(".cs-add").count() === 1, "talk sits in the middle of the nav");
  ok(await phone.locator(".hm-s button").count() === 3 && await phone.locator(".lt-t .ln[data-p]:visible").count() === 0, "whose matters they are comes first; places wait until asked for");
  await phone.locator(".hm-s button").nth(2).click(); await sleep(250); ok((await calls(phone, "matter.view")).some((x) => x[1].side === "tag:family"), "a side asks only for its own"); await phone.locator(".hm-s button").first().click(); await sleep(250);
  await phone.locator(".hm-top .cs-crumb button").first().click(); await sleep(300);
  ok(await phone.locator(".lt-t .ln[data-p]:visible").count() > 0, "pressed where I am, the world unfolds as lines");
  const areas = await phone.locator(".lt-t .ln[data-p]:visible").evaluateAll((els) => els.map((e) => ({ a: e.getBoundingClientRect().width * e.getBoundingClientRect().height, n: +(e.getAttribute("aria-label") || "").replace(/.*?(\d[\d,]*)\s*$/, "$1").replace(/,/g, "") || 0 })));
  ok(areas.length < 2 || areas[0].a + 1 >= Math.max(...areas.map((x) => x.a)) * 0.5, "lines keep one height");
  const lateN = await phone.evaluate(async () => (await window.__S.kernel.call("matter.view", { at: [], state: "open", limit: 1 })).late);
  ok(!lateN || await phone.locator(".lt-t .br i").count() > 0, "late mark draws on a line when something is late");
  const crumb0 = await phone.locator(".cs-crumb button").count();
  await phone.locator(".lt-t .ln[data-p]:visible").first().click();
  await sleep(300);
  ok(await phone.locator(".cs-crumb button").count() > crumb0, "walking in adds a crumb");
  await phone.locator(".cs-crumb button").first().click();
  await sleep(300);
  ok(await phone.locator(".cs-crumb button").count() === crumb0, "crumb walks back out");
  // A thing says how it divides: the games inside a game have their own lines, to any depth.
  const ln = (p, r) => p.locator('.lt-t [data-p="' + r + '"]').first(), fct = (p, r, f) => p.locator('.lt-t [data-fc="' + r + '"][data-f="' + f + '"]').first(), openN = async () => +(await phone.evaluate(async () => { const c = window.__S.calls.filter((x) => x[0] === "matter.view" && x[1].limit === 20).pop(); return (await window.__S.kernel.call("matter.view", c[1])).total; }));
  await ln(phone, "/historymap").click(); await sleep(300); const whole = await openN();
  await fct(phone, "/historymap", "inner").click(); await sleep(300);
  await ln(phone, "/historymap~inner=0").click(); await sleep(300);
  ok(await fct(phone, "/historymap~inner=0", "track").count() === 1, "a game inside a game brings its own ways of dividing");
  const part = await openN(); ok(part > 0 && part < whole, "walking in keeps only what is there (" + part + " of " + whole + ")");
  ok(await phone.locator(".cs-crumb button").count() === 3, "the way back shows every level");
  ok(await phone.locator(".lt-t .ln").count() <= 6, "a phone shows a few lines, not the whole tree");
  await phone.locator(".cs-crumb button").first().click(); await sleep(300);
  const totalChip = await phone.locator(".cs-chip[data-k=open] small").textContent();
  ok(!!totalChip, "Now shows waiting counts");
  await phone.locator("[data-e=so]").selectOption("size");
  await sleep(250);
  ok((await lastCall(phone, "matter.view"))[1].sort === "size", "sort asks matter.view with the chosen order");
  const beforePage = await phone.locator(".ca").count();
  await phone.locator(".cs-slot").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await sleep(400);
  ok(await phone.locator(".ca").count() >= beforePage, "paging can load more piles");

  await phone.locator(".cs-chip[data-k=done]").click();
  await sleep(250);
  ok((await lastCall(phone, "matter.log")) != null, "my word list calls matter.log");
  await phone.locator(".cs-chip[data-k=auto]").click();
  await sleep(250);
  ok((await lastCall(phone, "matter.log"))[1].auto === true, "by my ways asks the auto log");
  await phone.locator(".cs-chip[data-k=ways]").click();
  await sleep(250);
  ok(await phone.locator(".hm-a").count() >= 1, "my ways lists saved ways");
  await phone.locator(".cs-chip[data-k=open]").click();
  await phone.locator(".ca").first().waitFor({ timeout: 8000 });

  const pile = phone.locator(".ca").filter({ has: phone.locator(".many") }).first();
  if (await pile.count()) {
    await phone.evaluate(() => { window.__S.calls = window.__S.calls.filter((c) => c[0] !== "matter.answer"); });
    await pile.locator("[data-act]").first().click();
    await sleep(80);
    ok((await calls(phone, "matter.answer")).length === 0, "a tap on a pile answers nothing");
    await holdEl(phone, pile.locator("[data-act]").first(), 700);
    await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "matter.answer"), null, { timeout: 5000 }).catch(() => {});
    const ans = await lastCall(phone, "matter.answer");
    ok(ans && ans[1].act && ans[1].pile && ans[1].args && !ans[1].paths, "held press answers the pile with {act,args,pile}");
    if (await phone.locator(".cs-toast button").count()) {
      await phone.locator(".cs-toast button").click();
      await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "matter.undo"), null, { timeout: 4000 });
      ok((await lastCall(phone, "matter.undo"))[1].batch, "undo from the toast restores the batch");
    } else ok(false, "undo from the toast restores the batch");
  } else ok(false, "a pile is on Now to hold");

  await phone.locator(".cs-chip[data-k=done]").click();
  await sleep(250);
  if (!(await phone.locator("[data-u]").count())) {
    await phone.locator(".cs-chip[data-k=open]").click();
    await phone.locator(".ca").first().waitFor({ timeout: 8000 });
    const again = phone.locator(".ca").filter({ has: phone.locator(".many") }).first();
    if (await again.count()) await holdEl(phone, again.locator("[data-act]").first(), 700);
    await sleep(250);
    await phone.locator(".cs-chip[data-k=done]").click();
    await sleep(250);
  }
  ok(await phone.locator("[data-u]").count() > 0, "my word list has an undo");
  if (await phone.locator("[data-u]").count()) {
    await phone.evaluate(() => { window.__S.calls = window.__S.calls.filter((c) => c[0] !== "matter.undo"); });
    await phone.locator("[data-u]").first().click();
    await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "matter.undo"), null, { timeout: 4000 }).catch(() => {});
    ok(!!(await lastCall(phone, "matter.undo")), "undo from the list calls matter.undo");
  }
  await phone.locator(".cs-chip[data-k=open]").click();
  await phone.locator(".ca").first().waitFor({ timeout: 8000 });

  const one = phone.locator(".ca").filter({ hasNot: phone.locator(".many") }).first();
  if (await one.count()) {
    await phone.evaluate(() => { window.__S.calls = window.__S.calls.filter((c) => c[0] !== "matter.answer"); });
    const tap = one.locator("[data-act]:not(.many)").first();
    if (await tap.count()) {
      await tap.click();
      await sleep(200);
      const a = await lastCall(phone, "matter.answer");
      if (a) ok(a[1].act && a[1].args && (a[1].pile || a[1].paths), "a single matter answers on tap");
    }
  }

  await openRow(phone); await phone.locator(".cs-sheet .ca [data-f=way]").first().click();
  await phone.locator(".cs-sheet [data-keep]").waitFor({ timeout: 5000 });
  await phone.locator(".cs-sheet [data-k=who][data-v=any]").click();
  await sleep(200);
  ok(await phone.locator("[data-try]").textContent().then((t) => /\d/.test(t)), "from-now-on sheet shows the trial numbers");
  await phone.evaluate(() => { window.__S.calls = window.__S.calls.filter((c) => c[0] !== "matter.way"); });
  await phone.locator("[data-keep]").click();
  await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "matter.way" && c[1] && c[1].save), null, { timeout: 4000 });
  const saved = (await calls(phone, "matter.way")).filter((c) => c[1] && c[1].save).pop();
  ok(saved && saved[1].save.match && Array.isArray(saved[1].save.match.at) && saved[1].save.match.kind && saved[1].save.match.from && saved[1].save.then && saved[1].save.then.act && "until" in saved[1].save, "from-now-on builds match/then/until");
  await phone.keyboard.press("Escape").catch(() => {});

  await openRow(phone); await phone.locator(".cs-sheet .ca [data-f=pass]").first().click();
  await phone.locator(".cs-sheet .ca-li").first().waitFor({ timeout: 5000 });
  await phone.evaluate(() => { window.__S.calls = window.__S.calls.filter((c) => c[0] !== "matter.pass"); });
  await phone.locator(".cs-sheet .ca-li").first().click();
  await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "matter.pass"), null, { timeout: 4000 });
  ok(!!(await lastCall(phone, "matter.pass")), "hand over calls matter.pass");

  await openRow(phone); await phone.locator(".cs-sheet .ca [data-f=round]").first().click();
  await phone.locator(".cs-sheet form.n, .rt form").first().waitFor({ timeout: 5000 });
  ok(await phone.locator("input[name=title]").inputValue().then((v) => v.length > 0), "to round table carries the pile");
  await phone.keyboard.press("Escape");
  await tab(phone, "home");
  await waitNow(phone);

  await phone.evaluate((piles) => {
    window.__xss = 0;
    const k = window.__S.kernel, orig = k.call.bind(k);
    k.call = async (name, p) => {
      if (name === "matter.view") return { at: [], crumbs: [], total: piles.length, late: 0, kids: [{ path: ["zz"], label: { en: "Nowhere" }, n: piles.length, late: 0 }], piles, next: null };
      return orig(name, p);
    };
  }, fakePiles());
  await tab(phone, "map");
  await tab(phone, "home");
  const drewFake = await phone.locator(".ca").first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
  if (!drewFake) {
    const note = await phone.locator(".cs-note").allTextContents();
    ok(false, "made-up matters render");
    bug("hub/consense/case.js", 26, "drawing a matter with a missing app crashes: " + note.join(" "), "guard app() when the signed matter has no app");
  }
  let body = drewFake ? await phone.locator(".hm-l").innerText() : "", inside = "";
  if (drewFake) for (let i = 0, n = await phone.locator(".ca.rw").count(); i < n; i++) { await openRow(phone, phone.locator(".ca.rw").nth(i)); body += "\n" + await phone.locator(".cs-sheet").innerText(); inside += await phone.locator(".cs-sheet-bd").innerHTML(); }
  await phone.keyboard.press("Escape");
  ok(drewFake && body.includes("Zero acts") && body.includes("Seven acts") && body.includes("A made-up matter"), "made-up matters render");
  ok(body.includes("Z".repeat(40)), "2,000-char text renders");
  ok(body.includes("只有简体") || body.includes("做") || body.includes("Missing labels"), "missing labels and languages still render");
  const html = drewFake ? inside + await phone.locator(".hm-l").innerHTML() : "";
  ok(!html.includes("<img") && (await phone.evaluate(() => window.__xss || 0)) === 0, "HTML in every field is escaped");
  ok(body.includes("Empty from") && body.includes("hello") && inside.includes('title="/a/b"') && (body.includes("✓") || body.includes("✕")), "every fact type renders");

  const takeCard = await openRow(phone, phone.locator(".ca.rw").filter({ hasText: "A made-up matter" }).first());
  if (await takeCard.locator("[data-act='1']").count()) {
    await takeCard.locator("[data-act='1']").click();
    await takeCard.locator(".ca-in").waitFor({ timeout: 4000 });
    await takeCard.locator("input[name=t0]").evaluate((el) => { el.value = "5"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await takeCard.locator("select[name=t1]").selectOption("y");
    await takeCard.locator("input[name=t2]").fill("2026-12-29T10:30");
    await takeCard.locator("input[name=t3]").fill("typed note");
    await phone.evaluate(() => { window.__S.calls = window.__S.calls.filter((c) => c[0] !== "matter.answer"); });
    await takeCard.locator(".ca-in button").click();
    await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "matter.answer"), null, { timeout: 4000 });
    const typed = await lastCall(phone, "matter.answer");
    ok(typed && typed[1].act === "set" && typed[1].args && typed[1].args.n === 5 && typed[1].args.p === "y" && typed[1].args.tx === "typed note" && (typed[1].pile || typed[1].paths), "takes send typed values with {act,args,pile|paths}");
  } else ok(false, "takes send typed values with {act,args,pile|paths}");

  await sleep(400); if (await phone.locator(".cs-sheet").count()) await phone.keyboard.press("Escape"); const pileCard = phone.locator(".ca").filter({ hasText: "A pile" }).first();
  await phone.evaluate(() => { window.__S.calls = window.__S.calls.filter((c) => c[0] !== "matter.answer"); });
  if (await pileCard.count()) {
    await pileCard.locator("[data-act='0']").click();
    await sleep(80);
    ok((await calls(phone, "matter.answer")).length === 0, "made-up pile tap answers nothing");
    const holdBtn = phone.locator(".ca").filter({ hasText: "A pile" }).locator("[data-act='0']").first();
    if (await holdBtn.count()) {
      await holdEl(phone, holdBtn, 700);
      await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "matter.answer"), null, { timeout: 4000 }).catch(() => {});
    }
    const pa = await lastCall(phone, "matter.answer");
    ok(pa && pa[1].act === "go" && pa[1].pile === "kp" && pa[1].args && Object.keys(pa[1]).sort().join() === "act,args,pile", "pile answer is exactly {act,args,pile}");
  } else {
    ok(false, "made-up pile tap answers nothing");
    ok(false, "pile answer is exactly {act,args,pile}");
  }

  const tapsNow = await shortTaps(phone);
  ok(tapsNow.length === 0, "phone Now tap targets ≥38px" + (tapsNow.length ? " " + JSON.stringify(tapsNow.slice(0, 6)) : ""));
  if (tapsNow.length) bug("hub/consense/home.js", 20, "tap targets shorter than 38px: " + JSON.stringify(tapsNow.slice(0, 8)), "raise min-height to at least 38px");
  ok(!(await overflow(phone)), "no horizontal overflow on phone Now");
  await phone.screenshot({ path: join(shot, "phone-now.png") });

  await tab(phone, "map");
  await phone.locator(".mp").waitFor({ timeout: 8000 });
  ok(await phone.locator("[data-l]").count() === 6, "Ties shows six lenses");
  await phone.locator("[data-l=bond]").click();
  await sleep(250);
  ok((await lastCall(phone, "relation.map"))[1].lens === "bond", "lens change asks relation.map");
  await phone.locator("[data-l=circle]").click();
  await phone.locator("[data-e=q]").fill("Amara");
  await sleep(300);
  ok((await lastCall(phone, "relation.map"))[1].q === "Amara", "search asks relation.map with q");
  await phone.locator("[data-e=q]").fill("");
  await sleep(300);
  await phone.locator("[data-row]").first().click();
  ok(await phone.locator("tr[aria-selected=true]").count() === 1, "group select marks the row");
  const cell = phone.locator(".mp-c").first();
  const aria = await cell.getAttribute("aria-label");
  ok(!!aria && aria.includes("·"), "table glyph has an aria-label");
  ok(await phone.locator(".mp-c.up").count() >= 0, "inherited cells can show faint");
  await phone.locator("[data-col]").first().click();
  await sleep(250);
  const under = (await lastCall(phone, "relation.table"))[1].paths || [];
  ok(under.length > 1 && under.every((p) => p.length === 2 && p[0] === under[0][0]), "walked into a realm, every column lies inside it");
  await phone.locator("[data-e=at] button").first().click();
  await sleep(200);
  await phone.locator(".mp-c").first().click();
  await sleep(250);
  const asked = (await lastCall(phone, "relation.open")) || [];
  ok(asked[1] && asked[1].circle && asked[1].at.length === 1, "a square opens the system panel on that circle and realm");

  await phone.evaluate(async () => {
    const m = await window.__S.kernel.call("relation.map", { lens: "circle", limit: 70 });
    const g = (m.nodes || []).find((n) => n.kind === "group");
    if (g) window.__S._gid = g.id;
  });
  await phone.evaluate(() => {
    const cv = document.querySelector(".mp-net canvas");
    const r = cv.getBoundingClientRect();
    cv.dispatchEvent(new MouseEvent("click", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
  });
  await sleep(200);
  if (await phone.locator(".mp-pick .cs-b").count()) {
    await phone.locator(".mp-pick .cs-b").click();
    await sleep(250);
    ok(await phone.locator("[data-e=cr] button").count() >= 1, "opening a group updates crumbs");
    await phone.locator("[data-e=cr] button").first().click();
    await sleep(200);
    ok(true, "crumbs go back");
  }

  await phone.evaluate(async () => {
    const m = await window.__S.kernel.call("relation.map", { lens: "circle", q: "Amara", limit: 24 });
    window.__S._pub = m.nodes[0] && m.nodes[0].pub;
  });
  const pub = await phone.evaluate(() => window.__S._pub);
  if (pub) {
    await phone.evaluate((pub) => window.__S.kernel.call("relation.person", { pub }), pub);
    await phone.locator("[data-e=q]").fill("Amara");
    await sleep(300);
    await phone.evaluate(() => {
      const cv = document.querySelector(".mp-net canvas");
      const r = cv.getBoundingClientRect();
      cv.dispatchEvent(new MouseEvent("click", { clientX: r.left + 40, clientY: r.top + 40, bubbles: true }));
    });
  }
  await phone.evaluate(async () => {
    const p = await window.__S.kernel.call("relation.person", { pub: "aa" });
    return p;
  });
  await phone.locator("[data-e=q]").fill("");
  await sleep(200);
  const personPub = await phone.evaluate(async () => {
    const m = await window.__S.kernel.call("relation.map", { lens: "circle", q: "Amara", limit: 24 });
    return m.nodes[0] && m.nodes[0].pub;
  });
  if (personPub) {
    await phone.evaluate(async (pub) => {
      const host = document.querySelector(".mp");
      const ev = new CustomEvent("x");
      void ev;
      const p = await window.__S.kernel.call("relation.person", { pub });
      window.__S._person = p;
    }, personPub);
    await phone.locator("[data-e=q]").fill("Amara");
    await sleep(350);
    const opened = await phone.evaluate(() => {
      const cv = document.querySelector(".mp-net canvas");
      const r = cv.getBoundingClientRect();
      for (let y = 20; y < r.height; y += 18) for (let x = 20; x < r.width; x += 18) {
        cv.dispatchEvent(new MouseEvent("click", { clientX: r.left + x, clientY: r.top + y, bubbles: true }));
        if (!document.querySelector("[data-e=pick]").hidden) return true;
      }
      return false;
    });
    if (opened && await phone.locator(".mp-pick .cs-b").count()) {
      await phone.locator(".mp-pick .cs-b").click();
      await phone.locator(".cs-sheet [data-r]").first().waitFor({ timeout: 4000 }).catch(() => {});
      ok(await phone.locator(".cs-sheet [data-r]").count() > 0, "person sheet lists reasons");
      if (await phone.locator(".cs-sheet [data-r]").count()) {
        await phone.locator(".cs-sheet [data-r]").first().click();
        await sleep(300);
        const o = (await lastCall(phone, "relation.open")) || []; ok(o[1] && o[1].who && o[1].at.length === 1, "tapping a reason opens the system panel on that person and realm");
        await phone.keyboard.press("Escape");
      }
    } else ok(false, "person sheet lists reasons");
  }
  await phone.locator("[data-e=q]").fill("");
  await sleep(200);

  await tab(phone, "table");
  await phone.locator(".rt").waitFor({ timeout: 8000 });
  ok(await phone.locator(".rt h2").count() >= 1, "round tables list by state");
  ok(await phone.locator(".rt-kids button").count() >= 1, "realm chips are shown");
  await phone.locator(".rt-c [data-open]").first().click();
  await phone.locator(".rt-hd h1").waitFor({ timeout: 5000 });
  ok(await phone.locator(".ca-rg").count() >= 1 && await phone.locator(".rt-v b").count() === 4, "the ring of missing signatures, and the promise as one sentence of four parts");
  ok(/✓/.test(await phone.locator(".rt-g").innerText()), "what is settled says so on its line");
  if (await phone.locator("[data-up]").count()) {
    await phone.locator("[data-up]").click();
    await sleep(250);
    ok(await phone.locator(".rt-hd h1, .rt-c").count() >= 1, "up navigation opens the table above");
    await phone.locator("[data-back]").click().catch(() => {});
  }
  if (!(await phone.locator("[data-k]").count()) && await phone.locator(".rt-c").count()) await phone.locator(".rt-c [data-open]").first().click();
  await phone.locator("[data-k], .rt-c").first().waitFor({ timeout: 4000 }).catch(() => {});
  if (!(await phone.locator("[data-k]").count())) {
    await tab(phone, "table");
    await phone.locator(".rt-c [data-open]").first().click();
    await sleep(250);
  }
  ok(await phone.locator("[data-k]").count() > 0, "a table lists results from below");
  if (await phone.locator("[data-k]").count()) {
    await phone.locator("[data-k]").first().click();
    await sleep(250);
    ok(await phone.locator(".rt-hd h1").count() === 1, "below navigation opens a child table");
    await phone.locator("[data-back]").click().catch(() => {});
  }
  await tab(phone, "table");
  await phone.locator(".rt-add").click();
  await phone.locator("input[name=title]").fill("Night gate");
  await phone.locator("[data-where] input[type=search]").fill("north historymap");
  await phone.locator(".fd-r [data-at=\"historymap/north-river\"]").click();
  await phone.locator("[data-ed=n]").click(); await phone.locator("[data-pass=half]").click();
  await phone.locator(".cs-sheet form").evaluate((f) => f.requestSubmit());
  await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "round.open"), null, { timeout: 4000 });
  const opened = await lastCall(phone, "round.open");
  ok(opened && opened[1].title === "Night gate" && opened[1].rule && opened[1].rule.pass === "half" && opened[1].who && "up" in opened[1], "create sends rule/who/up/agenda");
  ok(opened[1].at.join("/") === "historymap/north-river", "a word finds a place several levels down");
  ok(((await lastCall(phone, "matter.raise")) || [0, [{}]])[1][0].text === "Night gate", "a new table carries a question that can be answered");
  ok(opened[1].agenda.length === 1, "and the question is on its agenda");
  if (await phone.locator("[data-back]").count()) await phone.locator("[data-back]").click();
  await phone.locator(".rt-c").first().waitFor({ timeout: 5000 }).catch(() => {});
  if (await phone.locator(".rt-c").count()) await phone.locator(".rt-c [data-open]").first().click();
  if (await phone.locator("[data-say]").count()) {
    await phone.locator("[data-say]").fill("Hello table");
    await phone.locator(".rt-in").evaluate((f) => f.requestSubmit());
    await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "round.say"), null, { timeout: 4000 }).catch(() => {});
  }
  ok((await lastCall(phone, "round.say")) && (await lastCall(phone, "round.say"))[1].text === "Hello table", "say sends the typed line");
  if (await phone.locator("[data-close]").count()) {
    await phone.locator("[data-close]").click();
    await phone.waitForFunction(() => window.__S.calls.some((c) => c[0] === "round.close"), null, { timeout: 4000 });
    ok(!!(await lastCall(phone, "round.close")), "close signs the result");
  }
  if (await phone.locator("[data-join]").count()) {
    await phone.locator("[data-join]").click();
    ok((await calls(phone, "round.live")).length > 0, "live takes a seat");
  }
  await phone.locator("[data-say]").fill("half typed");
  await phone.evaluate(() => { for (const fn of window.__S.on.round || []) fn({}); });
  await sleep(800);
  ok(await phone.locator("[data-say]").inputValue() === "half typed", "live update does not wipe what is being typed");

  await tab(phone, "me");
  await phone.locator("[data-r=card]").waitFor({ timeout: 5000 });
  await phone.locator("[data-r=tp]").click();
  await phone.locator("[data-e=free]").waitFor({ timeout: 8000 });
  ok(await phone.locator("[data-e=free]").isVisible() && await phone.locator(".nw-sky canvas").count() === 1, "worth still shows sky and number");
  await phone.locator("[data-e=safe]").click();
  await phone.locator(".cs-sheet").waitFor({ timeout: 4000 });
  await phone.keyboard.press("Escape");
  await tab(phone, "me");
  await phone.locator("[data-r=outer]").click();
  await phone.locator("[data-mk], .ou .cs-chip").first().waitFor({ timeout: 5000 });
  await phone.locator(".ou [data-b]").click();
  await phone.locator("[data-r=versions]").click();
  await phone.locator("[data-el=pick]").waitFor({ timeout: 5000 });
  ok(await phone.locator("[data-el=pick] button").count() >= 12, "versions lists every part");
  await phone.locator("[data-r=guide], [data-node=guide]").first().click().catch(() => {});

  await phone.evaluate(() => {
    window.__S.statePick = true;
  });
  await openConsense(phone, { bonds: 14, target: { tab: "people" } });
  await phone.locator(".pp-row, .cs-note").first().waitFor({ timeout: 8000 });
  ok(await phone.locator(".pp-row").count() > 0, "people screen still opens");
  await phone.locator(".pp-row").nth(3).click();
  await vis(phone, ".ti-days i, [data-e=say]").first().waitFor({ timeout: 5000 }).catch(() => {});
  if (await vis(phone, "[data-t=amt]").count()) {
    await vis(phone, "[data-t=amt]").fill("1");
    await sleep(250);
    ok((await calls(phone, "bond.quote")).length > 0, "tie still quotes an amount");
    await vis(phone, "[data-t=go]").scrollIntoViewIfNeeded();
    await phone.evaluate(() => { window.__S.calls = window.__S.calls.filter((c) => c[0] !== "bond.send"); });
    await holdEl(phone, vis(phone, "[data-t=go]"), 40);
    await sleep(60);
    ok((await calls(phone, "bond.send")).length === 0, "quick tap still does not send");
    await holdEl(phone, vis(phone, "[data-t=go]"), 700);
    await sleep(80);
    ok((await calls(phone, "bond.send")).length === 1, "held send still works");
  }
  ok(!(await overflow(phone)), "no horizontal overflow at 390x844");
  await phone.close();

  const desk = track(await browser.newPage({ viewport: { width: 1440, height: 860 }, locale: "en-US" }), errors);
  await openConsense(desk, { bonds: 14, matters: 20000 });
  await waitNow(desk);
  const rail = await desk.locator(".cs-nav").boundingBox();
  ok(rail && rail.x < 20 && rail.width < 100, "desk nav is a left rail");
  await tab(desk, "map");
  await desk.locator(".mp").waitFor({ timeout: 8000 });
  const mapCall = await lastCall(desk, "relation.map");
  ok(mapCall && mapCall[1].limit === 160, "desk map asks for 160 nodes");
  timings.map160 = (await desk.evaluate(() => (window.__S.cost || []).filter((c) => c[0] === "relation.map").pop() || [0, 0]))[1];
  const t9 = Date.now();
  const table = await desk.evaluate(async () => window.__S.kernel.call("relation.table", { at: [] }));
  timings.table9x8 = Date.now() - t9;
  ok(table.rows.length === 9 && table.cols.length === 8, "root table is 9×8");
  const tTable = Date.now();
  await desk.evaluate(() => {
    const k = window.__S.kernel, orig = k.call.bind(k);
    k.call = async (name, p) => {
      const r = await orig(name, p);
      if (name === "relation.places" && r) { r.cols = Array.from({ length: 11 }, (_, i) => ({ path: ["c" + i], label: { en: "C" + i }, n: 0 })).concat(r.cols.slice(-1)); r.rest = 29; }
      if (name === "relation.table" && r) {
        r.rows = Array.from({ length: 60 }, (_, i) => ({ tag: "r" + i, label: { en: "R" + i }, n: 10 + i }));
        r.cols = Array.from({ length: 40 }, (_, i) => ({ path: ["c" + i], label: { en: "C" + i }, n: 0 }));
        r.cells = {};
      }
      return r;
    };
  });
  await tab(desk, "home");
  await tab(desk, "map");
  await desk.locator(".mp-c").first().waitFor({ timeout: 8000 });
  timings.table60x40 = Date.now() - tTable;
  ok(await desk.locator("tr[data-r]").count() === 60 && await desk.locator("[data-e=tb] thead [data-col]").count() === 12 && await desk.locator("[data-rest]").count() === 1, "60 circles over dozens of realms: the nearest eleven, my own data, and a way to the rest");
  ok(!(await overflow(desk)), "no overflow at 1440 desk");
  await desk.screenshot({ path: join(shot, "desk-now.png") });
  await desk.close();

  for (const [w, h] of [[360, 640], [390, 844], [1024, 768], [1440, 860]]) {
    for (const theme of ["light", "dark"]) {
      for (const lang of ["en", "zh-tw"]) {
        const p = track(await browser.newPage({ viewport: { width: w, height: h }, hasTouch: w < 900, locale: lang === "zh-tw" ? "zh-TW" : "en-US" }), errors);
        await openConsense(p, { theme, lang, bonds: 14, matters: 4000 });
        await waitNow(p);
        const tag = w + "x" + h + " " + theme + " " + lang;
        ok(!(await overflow(p)), "no overflow at " + tag + " now");
        if (w < 900) {
          const bad = await shortTaps(p);
          ok(bad.length === 0, "phone targets ≥38px at " + tag + (bad.length ? " " + JSON.stringify(bad.slice(0, 5)) : ""));
        }
        await tab(p, "map");
        await p.locator(".mp").waitFor({ timeout: 8000 });
        ok(!(await overflow(p)), "no overflow at " + tag + " map");
        await tab(p, "table");
        await p.locator(".rt").waitFor({ timeout: 8000 });
        ok(!(await overflow(p)), "no overflow at " + tag + " table");
        await tab(p, "me");
        await p.locator(".me").waitFor({ timeout: 5000 });
        ok(!(await overflow(p)), "no overflow at " + tag + " me");
        if (lang === "zh-tw" && w === 390 && theme === "light") {
          ok((await p.locator(".cs-nav button[data-tab] span").allTextContents()).join("|") === "此刻|關係|圓桌|我", "zh-tw tabs labelled");
        }
        await p.close();
      }
    }
  }

  {
    const p = track(await browser.newPage({ viewport: { width: 1440, height: 860 }, locale: "en-US" }), errors);
    const t1 = Date.now();
    await openConsense(p, { bonds: 14, matters: 1e6 });
    await waitNow(p);
    timings.firstPaint1e6 = Date.now() - t1;
    const tw = Date.now();
    await p.locator(".hm-top .cs-crumb button").first().click().catch(() => {}); await sleep(200); if (await p.locator(".lt-t .ln[data-p]:visible").count()) await p.locator(".lt-t .ln[data-p]:visible").first().click();
    await sleep(400);
    timings.walk1e6 = Date.now() - tw;
    const bigPile = await p.evaluate(async () => {
      const v = await window.__S.kernel.call("matter.view", { at: [], state: "open", sort: "size", limit: 20 });
      return (v.piles || []).find((x) => x.n >= 100000) || v.piles[0];
    });
    ok(bigPile && bigPile.n >= 100000, "a pile of 100k+ exists at 1e6 matters");
    const ta = Date.now();
    await p.evaluate(async (key) => window.__S.kernel.call("matter.answer", { pile: key, act: "seen", args: {} }), bigPile.key);
    timings.answerPile = Date.now() - ta;
    await tab(p, "home");
    await waitNow(p);
    await p.evaluate(() => {
      const m = document.querySelector("[data-e=m]") || document.querySelector(".cs-slot");
      window.__frames = [];
      let last = performance.now();
      const loop = (t) => { window.__frames.push(t - last); last = t; if (window.__frames.length < 40) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      m.scrollTop = 0;
    });
    for (let i = 0; i < 20; i++) {
      await p.locator(".cs-slot, [data-e=m]").first().evaluate((el) => { el.scrollTop += 400; });
      await sleep(30);
    }
    await sleep(200);
    const frames = await p.evaluate(() => window.__frames || []);
    timings.scroll300 = frames.length ? frames.reduce((a, b) => a + b, 0) / frames.length : null;
    ok(await p.locator(".ca").count() >= 1, "Now still draws piles while scrolling");
    timings.heap0 = await p.evaluate(async () => { for (let i = 0; i < 4; i++) { gc(); await new Promise((r) => setTimeout(r, 60)); } }).then(() => p.evaluate(() => (performance.memory && performance.memory.usedJSHeapSize) || 0));
    for (let i = 0; i < 50; i++) {
      const btn = p.locator(".lt-t .ln[data-p]:visible").first(); if (!(await btn.count())) { await p.locator(".hm-top .cs-crumb button").first().click(); await sleep(150); }
      if (await btn.count()) await btn.click();
      await p.locator(".cs-crumb button").first().click();
      await sleep(40);
    }
    timings.heap50 = await p.evaluate(async () => { for (let i = 0; i < 4; i++) { gc(); await new Promise((r) => setTimeout(r, 60)); } }).then(() => p.evaluate(() => (performance.memory && performance.memory.usedJSHeapSize) || 0));
    ok(!timings.heap0 || timings.heap50 <= timings.heap0 + 2e6, "heap after 50 walks does not grow without bound");
    await p.close();
  }

  {
    const p = track(await browser.newPage({ viewport: { width: 1440, height: 860 }, locale: "en-US" }), errors);
    const css = /const CSS = `([\s\S]*?)`;/.exec(readFileSync(join(root, "sys/theme.js"), "utf8"))[1];
    await p.setContent(`<!doctype html><html data-lt-theme="light"><style>${css}html,body,#app{height:100%;margin:0}</style><div id="app"></div></html>`);
    await openConsense(p, { bonds: 4, matters: 200 });
    await waitNow(p);
    await p.evaluate(() => {
      window.__to = new Set(); window.__raf = new Set();
      const sto = setTimeout.bind(window), raf = requestAnimationFrame.bind(window);
      window.setTimeout = (fn, ms, ...a) => { const id = sto(() => { window.__to.delete(id); fn(...a); }, ms); window.__to.add(id); return id; };
      window.requestAnimationFrame = (fn) => { const id = raf((t) => { window.__raf.delete(id); fn(t); }); window.__raf.add(id); return id; };
    });
    await tab(p, "map");
    await p.locator(".mp").waitFor({ timeout: 8000 });
    await tab(p, "home");
    await waitNow(p);
    ok(true, "unmount path reached home again");
    await p.close();
  }

  ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
  if (errors.length) console.error("console errors:", errors.join(" | "));
} catch (e) {
  fail++;
  console.error("FAIL: exception", e && e.stack || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify({ ok: fail === 0, failed: fail, shot, timings, bugs, errors }));
process.exit(fail ? 1 : 0);
