// node test/knowledge-ui.mjs — Knowledge screenshots at phone and desk sizes.
import { readFileSync, mkdirSync } from "fs";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const src = readFileSync(new URL("../hub/engine/knowledge.js", import.meta.url), "utf8");
const body = src.slice(src.indexOf("{") + 1, src.lastIndexOf("}"));
const shot = "/tmp/knowledge/shots";
mkdirSync(shot, { recursive: true });
const pub = "ab".repeat(32);

const browser = await chromium.launch();
let fail = 0;
const ok = (c, n) => { if (!c) { fail++; console.error("FAIL:", n); } else console.log("ok", n); };

async function run(width, height, tag) {
  const page = await browser.newPage({ viewport: { width, height }, locale: "en-US" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setContent("<!doctype html><style>:root{--lt-bg:#f6f3ee;--lt-text:#1c1915;--lt-muted:#6b645c;--lt-surface:#fff;--lt-surface-2:#f3eee7;--lt-border:#e4ddd3;--lt-accent:#8b5a2b;--lt-font:ui-sans-serif,system-ui,sans-serif;--lt-sat:0px;--lt-sab:0px}html,body,#app{height:100%;margin:0}</style><div id=app></div>");
  await page.evaluate(({ body, pub, phone }) => {
    const tree = new Map();
    const key = (s) => (Array.isArray(s) ? s : String(s).split("/")).join("/");
    const put = (segs, body, meta) => tree.set(key(segs), { body, meta: meta || {} });
    const H = ["hub", "engine", "knowledge"];
    const shardOf = (term) => {
      let h = 2166136261;
      const s = String(term).toLowerCase();
      for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
      return ((h >>> 0) % 256).toString(16).padStart(2, "0");
    };
    const sid = shardOf("wisdom");
    put([...H, "reference"], { name: { en: "Reference" }, order: 1, icon: "R" }, { kind: "shelf", opener: H, name: "Reference" });
    const atlas = [...H, "reference", "atlas"];
    const harbor = [...H, "reference", "harbor"];
    put(atlas, { title: { en: "Atlas" }, description: { en: "A short work" }, featured: true, labels: true, shape: "rows" }, { kind: "work", opener: H, name: "Atlas" });
    put(harbor, { title: { en: "Harbor" }, description: { en: "Another work" }, labels: true, shape: "rows" }, { kind: "work", opener: H, name: "Harbor" });
    const ed = (work, id, lang, title, line) => {
      const path = [...work, id];
      put(path, { title, abbrev: id, lang, chunks: [{ id: "c1", sha256: "aa".repeat(32), size: 40 }] }, { kind: "edition", opener: H, name: id, lang });
      put([...path, ".pkg", "toc"], { nodes: [{ id: "P1", t: "Opening", c: "c1" }], alias: {} }, { kind: "data" });
      put([...path, ".pkg", "c", "c1"], { pages: [{ id: "P1", u: [{ k: "P1.1", t: line, n: "1" }] }] }, { kind: "data" });
    };
    ed(atlas, "en", "en", "English", "Wisdom begins in the atlas.");
    ed(atlas, "zh", "zh-Hant", "Chinese", "智慧從這裡開始。");
    ed(harbor, "en", "en", "English", "Wisdom also sits in the harbor.");
    const ix = (work, keys) => put([...work, ".pkg", "ix", sid], { format: "eus.knowledge/1", shard: sid, terms: { wisdom: keys } }, { kind: "data" });
    ix(atlas, ["P1.1"]);
    ix(harbor, ["P1.1"]);
    put([...atlas, ".overlays", pub], {
      format: "eus.knowledge/1", id: pub, kind: "note", scope: "community",
      title: { en: "Notes" },
      entries: { "P1.1": [{ t: "A note from someone trusted", kind: "note", at: 10 }, { t: "Harbor", k: "reference/harbor|P1.1", kind: "link", at: 11 }] },
    }, { kind: "layer", name: "Notes" });
    const childrenOf = (segs) => {
      const prefix = key(segs) + "/";
      const names = new Set();
      for (const k of tree.keys()) {
        if (!k.startsWith(prefix)) continue;
        const name = k.slice(prefix.length).split("/")[0];
        if (name) names.add(name);
      }
      return [...names];
    };
    window.kernel = {
      id: { pubHex: pub, traceid: "me@test" },
      env: { phone },
      trust: {
        activityHome: () => ["activity", "me", pub],
        impressions: async (pubs) => {
          const out = {};
          for (const p of pubs || []) out[String(p).toLowerCase()] = { level: String(p).toLowerCase() === pub ? 5 : 0, me: String(p).toLowerCase() === pub };
          return out;
        },
      },
      ledger: {
        at: async () => [{ ts: 10, pub, hash: "h" }],
        childrenOf: async (segs) => childrenOf(segs),
      },
      local: { get: async () => null, set: async () => {} },
      call: async (name) => {
        if (name === "pkg.progress") return { files: 0, done: 0, total: 0, have: 0, complete: false, active: false, items: [] };
        if (name === "carry.addSource") return { hash: "aa".repeat(32) };
        return null;
      },
      db: {
        watch: () => () => {},
        meta: async (segs) => (tree.get(key(segs)) || {}).meta || null,
        resolveJSON: async (segs) => { const row = tree.get(key(segs)); return row ? row.body : undefined; },
        writeJSON: async (segs, body, meta) => { put(segs, body, meta || { kind: "layer" }); return { hash: "h" }; },
        inspect: async () => ({ own: { hash: "h" }, community: [] }),
        remove: async () => {},
      },
    };
    window.LT = { PATHS: { HUB: ["hub"] }, Carry: { cidOf: () => "" } };
    const fn = new Function("kernel", "container", "LT", "target", body);
    return fn(window.kernel, document.querySelector("#app"), window.LT, ["hub", "engine", "knowledge"]);
  }, { body, pub, phone: width < 700 });
  await page.waitForSelector("text=A living knowledge base", { timeout: 8000 });
  await page.screenshot({ path: `${shot}/explore-${tag}.png` });
  ok(await page.locator("text=Explore").count(), tag + " explore");
  await page.locator(".lb-cover").first().click();
  await page.locator("text=Read").first().click();
  await page.waitForSelector("text=A note from someone trusted", { timeout: 8000 });
  await page.waitForSelector("text=Wisdom begins", { timeout: 8000 });
  await page.screenshot({ path: `${shot}/entry-${tag}.png` });
  await page.locator(".lb-row:not(.head)").first().click({ button: "right" });
  await page.locator(".lb-menu").waitFor({ timeout: 5000 });
  const menuText = await page.locator(".lb-menu").innerText();
  ok(/Open/.test(menuText) && /Compare/.test(menuText) && /Keep offline/.test(menuText) && /Add a note/.test(menuText) && /Copy reference/.test(menuText) && /Share/.test(menuText) && !/Select text/.test(menuText), tag + " entry menu");
  await page.screenshot({ path: `${shot}/entry-menu-${tag}.png` });
  await page.locator(".lb-h1").click();
  await page.locator(".lb-menu").waitFor({ state: "hidden", timeout: 5000 });
  ok(await page.locator("text=Chinese").count() + await page.locator("text=智慧從這裡開始").count(), tag + " side by side");
  ok(await page.locator(".lb-notes .row").count() === 2, tag + " note and link once");
  ok(await page.locator(".lb-lic").count() === 0, tag + " no empty legend");
  await page.locator(".lb-row:not(.head)").first().click();
  await page.locator("text=Add a note").click();
  await page.locator("#lb-nt").fill("A fresh community note");
  await page.locator("#lb-nsave").click();
  await page.waitForSelector("text=A fresh community note", { timeout: 8000 });
  await page.screenshot({ path: `${shot}/note-${tag}.png` });
  ok(true, tag + " note saved");
  await page.locator("#lb-back").click();
  await page.locator("#lb-back").click();
  await page.waitForSelector("#lb-q", { timeout: 8000 });
  await page.locator("#lb-q").fill("wisdom");
  await page.waitForSelector("text=Harbor", { timeout: 8000 });
  await page.screenshot({ path: `${shot}/search-${tag}.png` });
  const text = await page.locator("#app").innerText();
  ok(/Atlas/.test(text) && /Harbor/.test(text), tag + " search spans works");
  ok(!errors.length, tag + " no page errors " + errors.join("; "));
  await page.close();
}

try {
  await run(390, 844, "390x844");
  await run(1280, 800, "1280x800");
} catch (e) {
  fail++;
  console.error("FAIL:", e && e.message || e);
}
await browser.close();
console.log(JSON.stringify({ ok: fail === 0, failed: fail, shot }));
process.exit(fail ? 1 : 0);
