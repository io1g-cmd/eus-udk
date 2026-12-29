// node test/shell-windows.mjs — one float model: dock / close, tab hidden while floated,
// phone keeps a single PiP, a real app stays visible inside the float.
import { fileURLToPath } from "url";
import { readFileSync, mkdirSync, statSync } from "fs";
import { createServer } from "http";
import { join, extname } from "path";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = new URL("..", import.meta.url);
const rootDir = fileURLToPath(root);
const src = readFileSync(new URL("../hub/engine/shell.js", import.meta.url), "utf8");
const body = src.slice(src.indexOf("{") + 1, src.lastIndexOf("}"));
const uiSrc = readFileSync(new URL("../core/ui.js", import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const shot = "/tmp/linetree-shell-windows";
mkdirSync(shot, { recursive: true });

const CSS = `:root{--lt-bg:#e7e9ee;--lt-surface:#fff;--lt-surface-2:#f3f4f7;--lt-text:#1c1e21;--lt-muted:#5c6370;--lt-faint:#8b909a;--lt-border:#d5d8de;--lt-bar:#f3f4f6;--lt-bar-edge:#e1e3e8;--lt-accent:#1a73e8;--lt-accent-soft:#e8f0fe;--lt-danger:#d93025;--lt-ok:#188038;--lt-shadow:0 8px 28px rgba(0,0,0,.18);--lt-font:ui-sans-serif,system-ui,sans-serif;--lt-mono:ui-monospace,monospace;--lt-bar-h:48px;--lt-sat:0px;--lt-sab:0px;--lt-sal:0px;--lt-sar:0px}html,body,#desk{height:100%;margin:0}`;

function boot(body) {
  const pub = "ab".repeat(32);
  const store = { local: {}, opened: [] };
  window.__store = store;
  const float = window.LT && window.LT.ui && window.LT.ui.float;
  window.LT = {
    U: { now: () => Date.now(), uid: () => Math.random().toString(36).slice(2, 8) },
    ui: { alert: async () => {}, confirm: async () => false, prompt: async () => null, float },
    chrome: {
      isPhone: () => false,
      vp: () => ({ z: 1, w: document.documentElement.clientWidth, h: window.innerHeight }),
      px: (n) => Number(n),
      apply: () => {},
      fabPos: () => null,
      set: () => {},
      ui: () => ({}),
      get: () => ({ scale: 100 }),
    },
  };
  const svc = {};
  const apps = [
    { name: "Notes", path: ["hub", "notes"], shelf: [] },
    { name: "Calendar", path: ["hub", "calendar"], shelf: [] },
  ];
  const kernel = {
    id: { pubHex: pub, traceid: "me@test" },
    config: {},
    app: null,
    _svc: svc,
    svcList: () => Object.fromEntries(Object.entries(svc).map(([k, v]) => [k, Object.keys(v || {})])),
    svc(ns, impl) { if (impl) svc[ns] = impl; else delete svc[ns]; },
    declareShell: async () => {},
    call: async (ref, params) => {
      const dot = String(ref).indexOf(".");
      const fn = dot > 0 && svc[ref.slice(0, dot)] && svc[ref.slice(0, dot)][ref.slice(dot + 1)];
      if (typeof fn !== "function") return null;
      const args = Array.isArray(params) ? params : params == null ? [] : [params];
      return fn(...args);
    },
    local: {
      get: async (k) => (Object.prototype.hasOwnProperty.call(store.local, JSON.stringify(k)) ? store.local[JSON.stringify(k)] : null),
      set: async (k, v) => { store.local[JSON.stringify(k)] = v; },
    },
    db: { watch: () => () => {}, inspect: async () => ({ claims: [] }), resolveJSON: async () => null, writeJSON: async () => {}, remove: async () => {} },
    blobs: { getJSON: async () => null },
    ledger: { childrenOf: async () => [], at: async () => [], dropLocal: async () => false },
    trust: { activityHome: () => ["activity", "me@test", pub] },
    appStatePath: () => ["profile", "me@test", pub, "state"],
    on: () => () => {},
    kiosk: () => null,
    hideFab: () => null,
    asked: () => true,
    live: () => false,
    canRun: async () => true,
    launchMode: async () => "run",
    listAutostart: async () => [],
    listMenu: async () => apps.map((a) => Object.assign({ on: true }, a)),
    listMenuFolders: async () => [],
    listInstall: async () => apps.slice(),
    listServices: async () => [],
    unmount() {},
    async run(path, container) {
      const name = (path && path[path.length - 1]) || "app";
      const color = name === "calendar" ? "#dcfce7" : "#dbeafe";
      const frame = document.createElement("iframe");
      frame.title = name;
      frame.style.cssText = "display:block;width:100%;height:100%;border:0;background:" + color;
      frame.srcdoc = "<!doctype html><title>" + name + "</title><body style=\"margin:0;background:" + color + ";font:22px sans-serif;color:#1a1a1a\"><div style=\"padding:18px\"><h1 style=\"margin:0 0 8px;font-size:32px\">" + name + "</h1><p class=\"mark\">kept</p></div></body>";
      container.appendChild(frame);
      store.opened.push(path.join("/"));
      return;
    },
    install: async () => {},
    uninstall: async () => {},
    ensureMenuFolder: async () => {},
    renameMenuShelf: async () => ({}),
    removeMenuShelf: async () => {},
    setAutostart: async () => {},
    setBackground: async () => {},
    setRunning: async () => {},
    setKiosk: async () => {},
    restartApp: async () => {},
    ask: async () => {},
    desk: async () => ({}),
    writeDesk: async () => {},
  };
  window.__kernel = kernel;
  const root = document.getElementById("desk");
  const fn = new Function("kernel", "container", "LT", "target", body);
  fn(kernel, root, window.LT, null);
  HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error("no-fs"));
  document.exitFullscreen = () => Promise.resolve();
}

async function pressTab(page, sel, pointerType) {
  const tab = page.locator(sel).first();
  const box = await tab.boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, pointerType };
  await page.evaluate(({ x, y, pointerType }) => {
    const el = document.querySelector(".sh-tab");
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType, pointerId: 1, button: 0, isPrimary: true }));
  }, at);
  if (pointerType === "touch") await page.waitForTimeout(560);
  await page.evaluate(({ x, y, pointerType }) => {
    const el = document.querySelector(".sh-tab");
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType, pointerId: 1, button: 0, isPrimary: true }));
  }, at);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US", deviceScaleFactor: 1, hasTouch: true });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.setContent("<!doctype html><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>" + CSS + "</style><div id=\"desk\"></div>");
  await page.addScriptTag({ content: uiSrc });
  await page.evaluate(boot, body);
  await page.waitForSelector("#sh-stage");
  ok((await page.locator("#sh-cap [data-a=wins]").count()) === 0, "no Windows overview button");

  await page.evaluate(() => window.__kernel.call("shell.open", [["hub", "notes"], { title: "Notes" }]));
  await page.waitForSelector(".sh-pane.on iframe");
  const tabItems = async (how) => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(30);
    if (how === "hold") {
      return page.evaluate(async () => {
        const el = document.querySelector(".sh-tab.on");
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        let n = 0;
        const c = () => { n++; };
        document.addEventListener("contextmenu", c, true);
        el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 11, button: 0, buttons: 1, clientX: x, clientY: y, isPrimary: true }));
        await new Promise((res) => setTimeout(res, 520));
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 11, button: 0, buttons: 0, clientX: x, clientY: y, isPrimary: true }));
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
        document.removeEventListener("contextmenu", c, true);
        const ctx = document.getElementById("sh-ctx");
        return { n, on: ctx.classList.contains("on"), items: [...ctx.querySelectorAll("button")].map((b) => b.getAttribute("data-a")) };
      });
    }
    if (how === "tap") await page.locator(".sh-tab.on").click();
    else await page.locator(".sh-tab.on").click({ button: "right" });
    await page.locator("#sh-ctx.on").waitFor();
    const items = await page.evaluate(() => [...document.querySelectorAll("#sh-ctx button")].map((b) => b.getAttribute("data-a")));
    return { n: 1, on: true, items };
  };
  const tapMenu = await tabItems("tap");
  const rightMenu = await tabItems("right");
  const holdMenu = await tabItems("hold");
  const tabWant = ["float", "fill", "min", "down", "x"];
  ok(tapMenu.items.join() === tabWant.join() && rightMenu.items.join() === tabWant.join() && holdMenu.items.join() === tabWant.join(),
    "tap, right-click and hold open the same tab menu: " + [tapMenu.items, rightMenu.items, holdMenu.items].map((a) => a.join("/")).join(" | "));
  ok(holdMenu.n === 1 && holdMenu.on, "hold+lift on a tab yields exactly one menu");
  await page.keyboard.press("Escape");
  await pressTab(page, ".sh-tab", "touch");
  await page.locator("#sh-ctx.on").waitFor();
  const menuText = await page.locator("#sh-ctx").innerText();
  ok(/Float/.test(menuText) && !/Open in window/.test(menuText), "phone long-press offers Float");
  await page.locator("#sh-ctx button[data-a=float]").click();
  await page.locator(".sh-pane.float").waitFor();
  ok((await page.locator(".sh-pane.float").count()) === 1, "phone floats one PiP");
  ok((await page.locator(".sh-tab", { hasText: "Notes" }).count()) === 0, "floated app leaves the taskbar");
  const phoneFrame = await page.evaluate(() => {
    const fr = document.querySelector(".sh-pane.float iframe");
    const r = fr.getBoundingClientRect();
    return { w: r.width, h: r.height, parent: fr.parentElement.className };
  });
  ok(phoneFrame.w > 80 && phoneFrame.h > 80 && /sh-pane/.test(phoneFrame.parent), "phone float iframe has size and stays in its pane");
  await page.frameLocator(".sh-pane.float iframe").locator("h1").waitFor();
  await page.screenshot({ path: shot + "/phone-pip.png" });

  await page.evaluate(() => window.__kernel.call("shell.open", [["hub", "calendar"], { title: "Calendar", window: true }]));
  await page.locator(".sh-pane.float iframe[title=calendar]").waitFor();
  ok((await page.locator(".sh-pane.float").count()) === 1, "a second phone float docks the first");
  ok((await page.locator(".sh-tab", { hasText: "Notes" }).count()) === 1, "the docked app is back on the taskbar");
  ok((await page.locator(".sh-tab", { hasText: "Calendar" }).count()) === 0, "the new float hides its tab");
  await page.keyboard.press("Escape");
  ok((await page.locator(".sh-pane.float").count()) === 1, "Escape does not close a float");

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(80);
  await page.evaluate(() => window.__kernel.call("shell.open", [["hub", "notes"], { title: "Notes", window: true }]));
  await page.locator(".sh-pane.float").nth(1).waitFor();
  ok((await page.locator(".sh-pane.float").count()) === 2, "desktop keeps two floats");
  const kept = await page.evaluate(() => {
    const frame = document.querySelector(".sh-pane.float iframe[title=notes]");
    frame.dataset.keep = "yes";
    const r = frame.getBoundingClientRect();
    return { keep: frame.dataset.keep, w: r.width, h: r.height, text: frame.contentDocument.body.innerText };
  });
  ok(kept.keep === "yes" && kept.w > 100 && kept.h > 100 && /notes/.test(kept.text), "float shows the same frame, with a real size");
  await page.locator(".sh-pane.float:has(iframe[title=notes]) [data-a=dock]").click();
  ok((await page.locator(".sh-pane.float iframe[data-keep=yes]").count()) === 0, "dock removes the float chrome");
  ok((await page.locator(".sh-pane.on iframe[data-keep=yes]").count()) === 1, "dock returns the same iframe to the stage");
  ok((await page.locator(".sh-tab", { hasText: "Notes" }).count()) === 1, "dock puts the tab back");

  await page.waitForTimeout(500);
  await page.locator(".sh-tab", { hasText: "Notes" }).click({ button: "right" });
  await page.locator("#sh-ctx button[data-a=float]").click();
  await page.locator(".sh-pane.float iframe[data-keep=yes]").waitFor();
  ok(true, "float again without reloading the frame");
  await page.locator(".sh-pane.float:has(iframe[data-keep=yes]) [data-a=x]").click();
  ok((await page.locator(".sh-tab", { hasText: "Notes" }).count()) === 0, "close removes the app");
  ok((await page.locator("iframe[data-keep=yes]").count()) === 0, "close drops the frame");

  const drag = await page.evaluate(async () => {
    window.__chromeN = 0;
    window.addEventListener("lt-chrome", () => { window.__chromeN++; });
    window.LT.chrome.px = (n) => Number(n) / 2;
    const el = document.querySelector(".sh-pane.float");
    const bar = el.querySelector(".sh-float-bar");
    const r = bar.getBoundingClientRect();
    const x = r.left + Math.min(80, r.width / 2), y = r.top + r.height / 2;
    const before = parseFloat(el.style.left);
    bar.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 3, button: 0, pointerType: "mouse" }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true, clientX: x - 100, clientY: y + 40, pointerId: 3, button: 0, pointerType: "mouse" }));
    const shield = document.querySelector("#sh-shield").classList.contains("on");
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, clientX: x - 100, clientY: y + 40, pointerId: 3, button: 0, pointerType: "mouse" }));
    window.LT.chrome.px = (n) => Number(n);
    await new Promise((res) => setTimeout(res, 80));
    return { shield, before, after: parseFloat(el.style.left), chrome: window.__chromeN };
  });
  ok(drag.shield, "a shield covers iframes during drag");
  ok(drag.after - drag.before === -50, "drag distance follows page zoom (chrome.px)");
  ok(drag.chrome > 0, "moving a float sends a resize notice");

  const snapped = await page.evaluate(async () => {
    const el = document.querySelector(".sh-pane.float");
    const bar = el.querySelector(".sh-float-bar");
    const r = bar.getBoundingClientRect();
    const x = r.left + 40, y = r.top + 10;
    bar.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 4, button: 0, pointerType: "mouse" }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true, clientX: 30, clientY: y, pointerId: 4, button: 0, pointerType: "mouse" }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, clientX: 30, clientY: y, pointerId: 4, button: 0, pointerType: "mouse" }));
    await new Promise((res) => setTimeout(res, 40));
    return parseFloat(el.style.left);
  });
  ok(snapped === 0, "a float near the left edge snaps to it");
  await page.waitForFunction(() => {
    const mem = window.__store.local[JSON.stringify(["shell", "win"])];
    return mem && Object.keys(mem).some((k) => mem[k] && Number.isFinite(mem[k].x));
  });
  ok(true, "last bounds are stored on this device");

  await page.locator("#sh-plus").click();
  await page.locator(".sh-menu .row", { hasText: "Calendar" }).click({ button: "right" });
  ok(/^Float$/m.test(await page.locator("#sh-ctx").innerText()) || /Float/.test(await page.locator("#sh-ctx").innerText()), "Start menu can Float");
  const survived = await page.evaluate(async () => {
    await window.__kernel.call("shell.open", [["hub", "calendar"], { cmd: "remount" }]);
    await window.__kernel.call("shell.fullscreen", [true]);
    const root = document.getElementById("sh-root");
    const pane = [...document.querySelectorAll(".sh-pane.float")].find((p) => p.querySelector("iframe[title=calendar]"));
    const btn = (a) => pane && pane.querySelector("[data-a=" + a + "]");
    return {
      fs: !!(root && root.classList.contains("is-fs")),
      floated: !!(pane && pane.classList.contains("float") && pane.classList.contains("on")),
      dock: !!(btn("dock") && btn("dock").textContent.includes("−")),
      big: !!(btn("big") && /□|❐/.test(btn("big").textContent)),
      x: !!(btn("x") && btn("x").textContent.includes("✕")),
    };
  });
  ok(survived.floated && survived.dock && survived.big && survived.x, "float survives remount with − □ ×: " + JSON.stringify(survived));
  ok(!survived.fs, "floated app not pulled into fullscreen");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator(".sh-pane.float:has(iframe[title=calendar]) [data-a=x]").click();
  ok((await page.locator(".sh-pane.float iframe[title=calendar]").count()) === 0, "remounted float stays closable");
  ok(!errors.length, "no page errors: " + errors.join(" | "));
} catch (e) {
  console.error(e);
  fail++;
  await page.screenshot({ path: shot + "/fail.png" }).catch(() => {});
} finally {
  await browser.close();
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  const u = decodeURIComponent((req.url || "/").split("?")[0]);
  const p = join(rootDir, u === "/" ? "index.html" : u.replace(/^\//, ""));
  if (!p.startsWith(rootDir)) { res.writeHead(403); res.end(); return; }
  try {
    if (statSync(p).isDirectory()) { res.writeHead(403); res.end(); return; }
    res.writeHead(200, { "content-type": types[extname(p)] || "application/octet-stream" });
    res.end(readFileSync(p));
  } catch { res.writeHead(404); res.end("missing"); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port + "/";

async function guest(width, height) {
  const b = await chromium.launch({ headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const p = await b.newPage({ viewport: { width, height }, locale: "en-US" });
  const err = [];
  p.on("pageerror", (e) => err.push(e.message));
  await p.goto(origin, { waitUntil: "domcontentloaded" });
  await p.click("#go");
  await p.waitForTimeout(250);
  await p.click("#go");
  const inj = await p.waitForSelector("#inj-skip", { timeout: 8000 }).then(() => true, () => false);
  if (inj) await p.click("#inj-skip");
  await p.waitForSelector("#sh-stage", { timeout: 120000 });
  return { b, p, err };
}
async function frameText(p, title) {
  for (const f of p.frames()) {
    if (f === p.mainFrame()) continue;
    const t = await f.evaluate(() => (document.body && document.body.innerText || "").replace(/\s+/g, " ").slice(0, 400)).catch(() => "");
    if (title === "knowledge" && /A living knowledge base|活的知識庫|活的知识库/.test(t)) return t;
    if (title === "worldtalk" && /Chats/.test(t)) return t;
  }
  return "";
}

try {
  const desk = await guest(1280, 800);
  ok(await desk.p.evaluate(() => {
    const el = document.getElementById("g-build");
    if (!el) return true;
    return el.hidden || getComputedStyle(el).display === "none";
  }), "login footer is gone after unlock");
  await desk.p.evaluate(() => window.kernel.call("shell.open", [["hub", "engine", "knowledge"], { title: "Knowledge" }]));
  await desk.p.waitForTimeout(1800);
  await desk.p.evaluate(() => window.kernel.call("shell.open", [["hub", "poc", "worldtalk"], { title: "WorldTalk" }]));
  await desk.p.waitForTimeout(1800);
  ok(/Chats/.test(await frameText(desk.p, "worldtalk")), "WorldTalk rendered on the stage before floating");
  await desk.p.evaluate(() => {
    const tab = [...document.querySelectorAll(".sh-tab")].find((el) => /WorldTalk/.test(el.textContent));
    tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 400, clientY: 760 }));
  });
  await desk.p.locator("#sh-ctx button[data-a=float]").click();
  await desk.p.locator(".sh-pane.float").waitFor();
  await desk.p.waitForTimeout(400);
  const live = await desk.p.evaluate(() => {
    const fr = document.querySelector(".sh-pane.float iframe");
    const r = fr.getBoundingClientRect();
    const lib = document.querySelector(".sh-pane.on:not(.float)");
    return { w: r.width, h: r.height, moved: fr.parentElement.classList.contains("sh-pane"), lib: !!(lib && lib.clientWidth > 200) };
  });
  const floated = await frameText(desk.p, "worldtalk");
  const stage = desk.p.frameLocator(".sh-pane.on:not(.float) iframe");
  const knowledgeUp = await stage.locator("text=A living knowledge base").waitFor({ timeout: 15000 }).then(() => true, () => false);
  ok(live.w > 200 && live.h > 200 && live.moved && /Chats/.test(floated), "WorldTalk content stays visible inside the float");
  ok(live.lib && knowledgeUp, "Knowledge content stays on the stage under the float");
  await desk.p.screenshot({ path: shot + "/desktop-worldtalk-over-library.png" });
  const wt = desk.p.frameLocator(".sh-pane.float iframe");
  await wt.locator("[data-tab=me]").click();
  await wt.locator("#wt-me-fixed [data-set='app:agents']").waitFor();
  const fixed = await wt.locator("#wt-me-fixed").innerText();
  ok(/Agents/.test(fixed) && /Asks, offers, rides and deliveries near you/.test(fixed) && /Market/.test(fixed) && /Buy and sell near you/.test(fixed), "Me prints Agents and Market in the hand-made style");
  const me = await wt.locator(".wt-scroll").innerText();
  ok(!/WorldTalk/.test(me) && !/hub\/agents|hub\/market|hub\/library/.test(me), "Me leaves WorldTalk out and does not show hub paths");
  await desk.p.evaluate(() => window.kernel.install({ name: "Sketch", path: ["hub", "sketch"], shelf: [] }));
  await wt.locator("#wt-me-apps").locator("text=Sketch").waitFor({ timeout: 8000 });
  const apps = await wt.locator("#wt-me-apps").innerText();
  const order = await wt.locator("#wt-me-apps [data-set]").evaluateAll((els) => els.map((b) => b.getAttribute("data-set")));
  ok(/Sketch/.test(apps) && !/Agents/.test(apps) && !/Market/.test(apps) && !/Knowledge/.test(apps) && !/Library/.test(apps) && !/Filer/.test(apps) && !/hub\/sketch/.test(apps), "Me lists Start-root apps under Agents and Market, without those three or folder apps");
  ok(order.includes("app:hub/sketch") && !order.some((id) => /agents|market|worldtalk/.test(id)), "the list under Agents and Market follows the Start root — " + order.join(","));
  await desk.p.locator(".sh-pane.float [data-a=big]").click();
  await wt.locator("#wt-me-apps").scrollIntoViewIfNeeded();
  await desk.p.screenshot({ path: shot + "/me-page.png" });
  await desk.b.close();

  const phone = await guest(390, 844);
  await phone.p.evaluate(() => window.kernel.call("shell.open", [["hub", "engine", "knowledge"], { title: "Knowledge" }]));
  await phone.p.waitForTimeout(1600);
  await phone.p.evaluate(() => window.kernel.call("shell.open", [["hub", "poc", "worldtalk"], { title: "WorldTalk", window: true }]));
  await phone.p.locator(".sh-pane.float").waitFor();
  await phone.p.waitForTimeout(800);
  ok((await phone.p.locator(".sh-pane.float").count()) === 1, "phone shows a single PiP over the stage app");
  ok(/Chats/.test(await frameText(phone.p, "worldtalk")), "phone PiP still has WorldTalk content");
  await phone.p.screenshot({ path: shot + "/phone-pip-over-library.png" });
  await phone.b.close();

  const callB = await chromium.launch({ headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const callP = await callB.newPage({ viewport: { width: 390, height: 844 } });
  await callP.goto(origin, { waitUntil: "domcontentloaded" });
  await callP.waitForFunction(() => window.LT && LT.Media && LT.ui && LT.ui.float);
  await callP.evaluate(async () => {
    const k = {
      id: { pubHex: "ab".repeat(32), traceid: "me@x" },
      config: { iceServers: [] },
      frames: { on() { return () => {}; } },
      local: { get: async () => null, set: async () => true },
      p2p: { byPub: new Map() },
      reach: async (pub) => ({ authed: true, pub, send() { return true; } }),
      svc(_n, api) { window.__api = api; },
      on() { return () => {}; },
      emit() {},
    };
    window.__media = window.LT.Media.mount(k);
    await window.__api.call({ peers: [{ pub: "cd".repeat(32), tid: "pal@x" }], video: true });
  });
  await callP.locator(".lt-av-pip").waitFor({ timeout: 8000 });
  const before = await callP.locator(".lt-av-pip").boundingBox();
  const grid = await callP.locator(".lt-av-grid").boundingBox();
  await callP.evaluate(({ x, y, tx, ty }) => {
    const el = document.querySelector(".lt-av-pip");
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 7, button: 0, pointerType: "mouse" }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: tx, clientY: ty, pointerId: 7, button: 0, pointerType: "mouse" }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: tx, clientY: ty, pointerId: 7, button: 0, pointerType: "mouse" }));
  }, { x: before.x + before.width / 2, y: before.y + 30, tx: grid.x + 24, ty: grid.y + grid.height - 40 });
  await callP.waitForTimeout(200);
  const after = await callP.evaluate(() => {
    const pip = document.querySelector(".lt-av-pip").getBoundingClientRect();
    const ctl = document.querySelector(".lt-av-ctl").getBoundingClientRect();
    const grid = document.querySelector(".lt-av-grid").getBoundingClientRect();
    return {
      corner: localStorage.getItem("lt-av-pip"),
      left: pip.left - grid.left,
      bottomGap: ctl.top - pip.bottom,
      w: pip.width, h: pip.height,
    };
  });
  ok(after.corner === "bl" && after.left < 40 && after.bottomGap > 0 && after.w > 40 && after.h > 40, "self-view snaps to the bottom-left corner and stays off the controls");
  await callP.screenshot({ path: shot + "/call-self-view-corner.png" });
  await callB.close();
} catch (e) {
  console.error(e);
  fail++;
} finally {
  server.close();
}

console.log(pass + " passed, " + fail + " failed");
if (fail) process.exit(1);
