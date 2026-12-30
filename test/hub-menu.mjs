// node test/hub-menu.mjs — Hub content-card menu. No live EUS server.
import { readFileSync, mkdirSync } from "fs";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const src = readFileSync(new URL("../hub/hub.js", import.meta.url), "utf8");
const body = src.slice(src.indexOf("{") + 1, src.lastIndexOf("}"));
const shot = "/tmp/linetree-hub-shots";
mkdirSync(shot, { recursive: true });
const pub = "ab".repeat(32);
let fail = 0;
const ok = (c, n) => { if (!c) { fail++; console.error("FAIL:", n); } else console.log("ok", n); };

const browser = await chromium.launch();
try {
  for (const [w, h, tag] of [[390, 844, "390x844"], [1280, 800, "1280x800"]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, locale: "en-US" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setContent("<!doctype html><style>:root{--lt-bg:#f6f3ee;--lt-text:#1c1915;--lt-muted:#6b645c;--lt-surface:#fff;--lt-surface-2:#f3eee7;--lt-border:#e4ddd3;--lt-accent:#8b5a2b;--lt-font:ui-sans-serif,system-ui,sans-serif;--lt-mono:ui-monospace,monospace}html,body,#app{height:100%;margin:0}</style><div id=app style=height:100%></div>");
    await page.evaluate(({ body, pub }) => {
      const store = { calls: [], clip: "", opened: null, endorsed: null, alert: "" };
      window.__store = store;
      const path = ["hub", "atlas"];
      const kernel = {
        id: { pubHex: pub, traceid: "me@test" },
        config: { carry: {} },
        call: async (name, params) => {
          store.calls.push([name, params]);
          if (name === "pkg.progress") return { files: 2, done: 0, total: 80, have: 0, complete: false, active: false };
          if (name === "pkg.keep") return { ok: true };
          if (name === "pkg.info" || name === "pkg.icon") return null;
          if (name === "device.copy") { store.clip = String(params || ""); return true; }
          return null;
        },
        db: {
          watch: () => () => {},
          resolveJSON: async () => ({ name: "Atlas", title: "Atlas", description: "A short work" }),
          meta: async () => ({ kind: "work", opener: ["hub", "engine", "knowledge"], name: "Atlas", description: "A short work" }),
          endorse: async (segs, hash) => { store.endorsed = { segs: segs.slice(), hash }; },
          inspect: async () => ({}),
        },
        trust: {
          best: async () => ({ hash: "abc" }),
          peerInfo: async () => null,
          impressions: async () => ({}),
        },
        ledger: { childrenOf: async () => ["atlas"] },
        listMenu: async () => [],
        openTab: async (segs) => { store.opened = (segs || []).slice(); },
        canRun: async () => false,
      };
      const LT = {
        PATHS: { HUB: ["hub"], PROFILE: ["profile"] },
        ui: { alert: async (m) => { store.alert = String(m); }, choice: async () => null },
        Carry: { suggestVia: () => "peers" },
        Sign: {
          hubNames: async () => ["atlas"],
          hubEntry: async (_k, segs) => ({
            path: segs.slice(), id: "atlas", app: false, content: true, kids: [],
            hash: "abc", meta: { kind: "work", name: "Atlas", description: "A short work" },
            kind: "work", opener: ["hub", "engine", "knowledge"], name: "Atlas", desc: "A short work",
          }),
        },
      };
      const fn = new Function("kernel", "container", "LT", body);
      fn(kernel, document.querySelector("#app"), LT);
    }, { body, pub });
    await page.locator(".hb-tile[data-content]").waitFor({ timeout: 8000 });
    await page.locator(".hb-tile[data-content] .hb-nm b").click({ button: "right" });
    await page.locator(".hb-ctx").waitFor({ timeout: 5000 });
    const text = await page.locator(".hb-ctx").innerText();
    ok(/Open/.test(text) && /Get/.test(text) && /Back this/.test(text) && /Share link/.test(text) && /Properties/.test(text) && !/Select text/.test(text), tag + " content menu");
    await page.screenshot({ path: shot + "/card-menu-" + tag + ".png" });
    if (tag === "1280x800") {
      await page.locator(".hb-ctx button").filter({ hasText: "Share link" }).click();
      await page.waitForFunction(() => window.__store.clip === "eus:/hub/atlas");
      ok(true, "share link copies the EUS path");
      await page.locator(".hb-tile[data-content]").click({ button: "right" });
      await page.locator(".hb-ctx button").filter({ hasText: "Back this" }).click();
      await page.waitForFunction(() => window.__store.endorsed && window.__store.endorsed.hash === "abc" && window.__store.endorsed.segs.join("/") === "hub/atlas");
      ok(true, "back this endorses the content");
      await page.locator(".hb-tile[data-content]").click({ button: "right" });
      await page.locator(".hb-ctx button").filter({ hasText: "Properties" }).click();
      await page.locator(".hb-sheet").waitFor({ timeout: 5000 });
      ok(/\/hub\/atlas/.test(await page.locator(".hb-sheet").innerText()) && /A short work/.test(await page.locator(".hb-sheet").innerText()), "properties show path and description");
      await page.locator(".hb-sheet [data-x]").click();
      await page.evaluate(() => new Promise((resolve) => {
        const el = document.querySelector(".hb-tile[data-content]");
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: r.x + 20, clientY: r.y + 20, pointerId: 4 }));
        setTimeout(resolve, 700);
      }));
      ok(!(await page.locator(".hb-ctx").count()), "touch hold is the platform contextmenu");
      await page.evaluate(() => {
        const el = document.querySelector(".hb-tile[data-content]");
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.x + 20, clientY: r.y + 20 }));
      });
      await page.locator(".hb-ctx button").filter({ hasText: "Open" }).waitFor({ timeout: 5000 });
      ok(true, "contextmenu opens the content menu");
    }
    ok(!errors.length, tag + " no page errors " + errors.join("; "));
    await page.close();
  }
} catch (e) {
  fail++;
  console.error("FAIL:", e && e.stack || e);
}
await browser.close();
console.log(JSON.stringify({ ok: fail === 0, failed: fail, shot }));
process.exit(fail ? 1 : 0);
