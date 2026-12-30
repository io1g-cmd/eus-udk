// node test/knowledge-real.mjs — screenshots against the packed Bible and Wikipedia.
import { readFileSync, existsSync, readdirSync, mkdirSync } from "fs";
import { createHash } from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pack = path.join(root, "packs/knowledge-full");
const man = JSON.parse(readFileSync(path.join(pack, "manifest.json"), "utf8"));
const src = readFileSync(path.join(root, "hub/engine/knowledge.js"), "utf8");
const body = src.slice(src.indexOf("{") + 1, src.lastIndexOf("}"));
const shot = "/tmp/knowledge/shots";
mkdirSync(shot, { recursive: true });
const via = { ipfs: 0, pack: 0 };

function fileFor(rel) {
  const ent = man.files[rel];
  return path.join(pack, (ent && ent.file) || rel);
}
async function readRel(rel) {
  const ent = man.files[rel];
  if (rel.includes("/.pkg/c/") && ent && ent.sha256) {
    const edition = rel.split("/.pkg/c/")[0];
    const id = rel.split("/").pop();
    const ed = man.files[edition];
    if (ed) {
      try {
        const meta = JSON.parse(readFileSync(fileFor(edition), "utf8"));
        const chunk = (meta.chunks || []).find((c) => c.id === id);
        const ref = String((chunk && (chunk.source || chunk.cid)) || "").replace(/^ipfs:\/\//, "");
        if (ref) {
          const url = "https://ipfs.filebase.io/ipfs/" + ref.split("/").filter(Boolean).map(encodeURIComponent).join("/");
          const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(12000) });
          if (r.ok) {
            const buf = Buffer.from(await r.arrayBuffer());
            if (createHash("sha256").update(buf).digest("hex") === ent.sha256) {
              via.ipfs++;
              return buf.toString("utf8");
            }
          }
        }
      } catch { /* local pack is the fallback */ }
    }
  }
  const abs = fileFor(rel);
  if (!existsSync(abs)) return null;
  via.pack++;
  return readFileSync(abs, "utf8");
}

const browser = await chromium.launch();
let fail = 0;
const ok = (c, n) => { if (!c) { fail++; console.error("FAIL:", n); } else console.log("ok", n); };

async function run(width, height, tag) {
  const page = await browser.newPage({ viewport: { width, height }, locale: "en-US" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.exposeFunction("packRead", (rel) => readRel(rel));
  await page.exposeFunction("packList", (rel) => {
    const abs = path.join(pack, rel);
    if (!existsSync(abs)) return [];
    return readdirSync(abs);
  });
  await page.exposeFunction("packMeta", (rel) => (man.files[rel] && man.files[rel].meta) || null);
  await page.setContent("<!doctype html><style>:root{--lt-bg:#f6f3ee;--lt-text:#1c1915;--lt-muted:#6b645c;--lt-surface:#fff;--lt-surface-2:#f3eee7;--lt-border:#e4ddd3;--lt-accent:#8b5a2b;--lt-font:ui-sans-serif,system-ui,sans-serif;--lt-sat:0px;--lt-sab:0px}html,body,#app{height:100%;margin:0}</style><div id=app></div>");
  await page.evaluate(({ body, phone }) => {
    const key = (s) => (Array.isArray(s) ? s : String(s).split("/")).join("/");
    const relOf = (segs) => key(segs).replace(/^hub\/knowledge\/?/, "");
    window.kernel = {
      id: { pubHex: "ab".repeat(32), traceid: "me@test" },
      env: { phone },
      trust: { activityHome: () => ["activity", "me", "ab"], impressions: async () => ({}) },
      ledger: {
        at: async () => [],
        childrenOf: async (segs) => window.packList(relOf(segs)),
      },
      local: { get: async () => null, set: async () => {} },
      call: async (name) => {
        if (name === "pkg.progress") return { files: 0, done: 0, total: 0, have: 0, complete: false, active: false, items: [] };
        if (name === "carry.addSource") return { hash: "aa".repeat(32) };
        return null;
      },
      db: {
        watch: () => () => {},
        meta: async (segs) => window.packMeta(relOf(segs)),
        resolveJSON: async (segs) => {
          const text = await window.packRead(relOf(segs));
          if (text == null) return undefined;
          try { return JSON.parse(text); } catch { return undefined; }
        },
        writeJSON: async () => ({ hash: "h" }),
        inspect: async () => ({ own: null, community: [] }),
        remove: async () => {},
      },
    };
    window.LT = { PATHS: { HUB: ["hub"] }, Carry: { cidOf: () => "" } };
    const fn = new Function("kernel", "container", "LT", "target", body);
    return fn(window.kernel, document.querySelector("#app"), window.LT, ["hub", "engine", "knowledge"]);
  }, { body, phone: width < 700 });
  await page.waitForSelector("text=Bible", { timeout: 20000 });
  await page.waitForSelector("text=Wikipedia", { timeout: 20000 });
  await page.waitForSelector(".lb-langs button >> text=Korean", { timeout: 20000 });
  ok(await page.locator(".lb-langs button", { hasText: /^ko$/ }).count() === 0, tag + " korean chip");
  await page.screenshot({ path: `${shot}/real-explore-${tag}.png` });
  ok(true, tag + " explore");
  await page.locator(".lb-cover", { hasText: "Bible" }).first().click();
  await page.waitForSelector("text=King James Version", { timeout: 20000 });
  await page.waitForSelector("text=Other sources", { timeout: 20000 });
  const editions = await page.locator(".lb-ed").count();
  ok(editions > 15 && editions < 40, tag + " deduped editions " + editions);
  const groups = await page.locator(".lb-grp").allTextContents();
  ok(groups.some((g) => /English/.test(g)) && groups.some((g) => /繁體中文|Chinese/.test(g)), tag + " grouped by language");
  await page.screenshot({ path: `${shot}/real-editions-${tag}.png`, fullPage: true });
  for (const id of ["en-kjv", "zh-cuv", "en-niv"]) {
    const box = page.locator(`input[data-v="${id}"]`);
    await box.scrollIntoViewIfNeeded();
    await box.check();
  }
  await page.locator("#lb-compare").click();
  await page.waitForSelector(".lb-h1", { timeout: 20000 });
  await page.locator("#lb-toc").click();
  await page.locator("#lb-tq").fill("John");
  await page.waitForSelector("[data-p='John.3']", { timeout: 20000 });
  await page.locator("[data-p='John.3']").click();
  await page.waitForSelector("text=only begotten", { timeout: 30000 });
  await page.waitForSelector("text=獨生子", { timeout: 30000 });
  await page.waitForSelector("text=one and only", { timeout: 30000 });
  await page.waitForSelector("text=Very", { timeout: 30000 });
  const john = await page.locator("#app").innerText();
  ok(!john.includes("*r") && /truly/.test(john), tag + " niv reads clean");
  const interleaved = width < 640;
  ok((await page.locator("#lb.lines").count()) === (interleaved ? 1 : 0), tag + (interleaved ? " interleaved" : " columns"));
  if (interleaved) {
    const full = await page.evaluate(() => {
      const cell = document.querySelector(".lb-row:not(.head) .lb-cell");
      const row = cell && cell.parentElement;
      if (!cell || !row) return false;
      return cell.getBoundingClientRect().width > row.getBoundingClientRect().width * 0.9;
    });
    ok(full, tag + " full width lines");
    ok(/KJV/.test(john) && /和合本/.test(john) && /NIV/.test(john), tag + " edition labels");
  }
  await page.screenshot({ path: `${shot}/real-john-${tag}.png` });
  ok(true, tag + " John 3");
  await page.locator("#lb-back").click();
  await page.locator("[data-crumb='hub/knowledge']").click();
  await page.waitForSelector(".lb-cover", { hasText: "Wikipedia" }, { timeout: 20000 });
  await page.locator(".lb-cover", { hasText: "Wikipedia" }).first().click();
  await page.locator("text=Read").first().click();
  await page.waitForSelector("text=CC BY-SA", { timeout: 45000 });
  await page.locator("#lb-toc").click();
  await page.locator("#lb-tq").fill("Love");
  await page.waitForSelector("[data-p='Q316']", { timeout: 20000 });
  await page.locator("[data-p='Q316']").click();
  await page.waitForFunction(() => {
    const h = document.querySelector(".lb-h1");
    const t = document.querySelector("#app").innerText;
    return h && h.textContent.trim() === "Love" && !t.includes("Fetching") && t.length > 120;
  }, null, { timeout: 45000 });
  await page.screenshot({ path: `${shot}/real-wiki-${tag}.png` });
  ok((await page.locator(".lb-h1").innerText()) === "Love", tag + " wikipedia article");
  await page.locator("#lb-back").click();
  await page.locator("[data-crumb='hub/knowledge']").click();
  await page.waitForSelector("#lb-q", { timeout: 20000 });
  await page.locator("#lb-q").fill("love");
  await page.waitForSelector(".lb-hitrow", { timeout: 90000 });
  await page.waitForFunction(() => {
    const t = document.querySelector("#app").innerText;
    return /Bible/.test(t) && /Wikipedia/.test(t);
  }, null, { timeout: 90000 });
  await page.screenshot({ path: `${shot}/real-search-${tag}.png` });
  const text = await page.locator("#app").innerText();
  ok(/Bible/.test(text) && /Wikipedia/.test(text) && /love/i.test(text), tag + " search love");
  ok(!errors.length, tag + " no page errors " + errors.join("; "));
  await page.close();
}

try {
  await run(390, 844, "390x844");
  await run(1280, 800, "1280x800");
} catch (e) {
  fail++;
  console.error("FAIL:", e && e.stack || e);
}
await browser.close();
console.log(JSON.stringify({ ok: fail === 0, failed: fail, via, shot }));
process.exit(fail ? 1 : 0);
