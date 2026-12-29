// node test/shell-menus.mjs — Start move picker, reorder, desktop menu, login footer, create busy state.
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
const sbSrc = readFileSync(new URL("../core/sandbox.js", import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const shot = "/tmp/linetree-shell-menus";
mkdirSync(shot, { recursive: true });
const SIZES = [[390, 844], [320, 568], [1280, 800]];

ok(sbSrc.includes("removeAllRanges"), "sandbox clears the selection when a menu opens");
ok(!sbSrc.includes("Select text") && !sbSrc.includes("armMenuSelect") && !sbSrc.includes("lt-select-fallback"), "guest frame does not inject Select text");
ok(sbSrc.includes('m.action === "menu"') && sbSrc.includes("contextmenu"), "pad menu still dispatches contextmenu");
ok(!/html,body\{[^}]*user-select:\s*none/.test(sbSrc), "sandbox does not turn selection off for the whole frame");
ok(!src.includes("Select text") && !src.includes("select-text") && !src.includes("bindLongPress"), "shell has no Select text item and no private long-press");
ok(src.includes("TAB_MENU") && src.includes('data-a="float"') && src.includes('data-a="fill"'), "one taskbar menu includes Float and Full screen");
ok(uiSrc.includes("caretRangeFromPoint") && uiSrc.includes("holdMs") && uiSrc.includes('new MouseEvent("contextmenu"'), "platform hold dispatches contextmenu and can select text");

const CSS = `:root{--lt-bg:#e7e9ee;--lt-surface:#fff;--lt-surface-2:#f3f4f7;--lt-text:#1c1e21;--lt-muted:#5c6370;--lt-faint:#8b909a;--lt-border:#d5d8de;--lt-bar:#f3f4f6;--lt-bar-edge:#e1e3e8;--lt-accent:#1a73e8;--lt-accent-soft:#e8f0fe;--lt-danger:#d93025;--lt-ok:#188038;--lt-shadow:0 8px 28px rgba(0,0,0,.18);--lt-font:ui-sans-serif,system-ui,sans-serif;--lt-mono:ui-monospace,monospace;--lt-bar-h:48px;--lt-sat:0px;--lt-sab:0px;--lt-sal:0px;--lt-sar:0px}html,body,#desk{height:100%;margin:0}`;

function boot(body) {
  const pub = "ab".repeat(32);
  const store = { local: {}, opened: [] };
  window.__store = store;
  const float = window.LT && window.LT.ui && window.LT.ui.float;
  window.LT = {
    U: { now: () => Date.now(), uid: () => Math.random().toString(36).slice(2, 8) },
    BASE_APP_SHELF: ["Engineers and Systems"],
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
    { name: "Notes", path: ["hub", "notes"], shelf: ["Engineers and Systems"] },
    { name: "Calendar", path: ["hub", "calendar"], shelf: [] },
    { name: "Tasks", path: ["hub", "tasks"], shelf: [] },
  ];
  const folders = [["Engineers and Systems"], ["Tools"]];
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
    listMenu: async () => apps.map((a) => ({ on: true, name: a.name, path: a.path.slice(), shelf: (a.shelf || []).slice() })),
    listMenuFolders: async () => folders.map((f) => f.slice()),
    listInstall: async () => apps.map((a) => ({ name: a.name, path: a.path.slice(), shelf: (a.shelf || []).slice() })),
    listServices: async () => [],
    unmount() {},
    async run(path, container) {
      const name = (path && path[path.length - 1]) || "app";
      const frame = document.createElement("iframe");
      frame.title = name;
      frame.style.cssText = "display:block;width:100%;height:100%;border:0;background:#dbeafe";
      frame.srcdoc = "<!doctype html><title>" + name + "</title><body style=\"margin:0;font:22px sans-serif\"><h1>" + name + "</h1></body>";
      container.appendChild(frame);
      return;
    },
    install: async (entry) => {
      const key = (entry.path || []).join("\n");
      const hit = apps.find((a) => a.path.join("\n") === key);
      if (!hit) return;
      if (entry.name) hit.name = entry.name;
      if (Array.isArray(entry.shelf)) hit.shelf = entry.shelf.map(String);
    },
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
  window.__apps = apps;
  const desk = document.getElementById("desk");
  const fn = new Function("kernel", "container", "LT", "target", body);
  fn(kernel, desk, window.LT, null);
}

async function shotAt(page, name) {
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(40);
    await page.screenshot({ path: shot + "/" + name + "-" + w + ".png" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US", deviceScaleFactor: 1, hasTouch: true });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.setContent("<!doctype html><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>" + CSS + "</style><div id=\"desk\"></div><p id=\"plain\">Select this sentence.</p>");
  await page.addScriptTag({ content: uiSrc });
  await page.evaluate(boot, body);
  await page.waitForSelector("#sh-stage");
  const selOff = await page.evaluate(() => getComputedStyle(document.getElementById("plain")).userSelect);
  ok(selOff !== "none", "plain text outside a menu stays selectable");
  await page.locator("#plain").click({ button: "right" });
  ok(!(await page.locator("#sh-ctx").evaluate((el) => el.classList.contains("on"))), "plain text has no EUS menu");

  await page.locator("#sh-stage").click({ button: "right", position: { x: 30, y: 30 } });
  await page.locator("#sh-ctx.on").waitFor();
  ok(/Settings/.test(await page.locator("#sh-ctx").innerText()), "desktop background has a menu");
  ok(!/Select text/.test(await page.locator("#sh-ctx").innerText()), "desktop background has no Select text");
  await page.keyboard.press("Escape");

  await page.locator("#sh-plus").click();
  await page.locator("#sh-menu.on").waitFor();
  await page.locator(".row.shelf", { hasText: "Tools" }).click();
  await page.fill("#sh-q", "Calendar");
  await page.locator("#sh-menu-list .row", { hasText: "Calendar" }).click({ button: "right" });
  await page.locator("#sh-ctx [data-a=move]").click();
  await page.locator("#sh-move-path").waitFor();
  ok((await page.locator("#sh-move-path").innerText()) === "Tools", "picker starts in the folder the Start menu has open");
  await page.locator(".sh-move [data-a=cancel]").click();
  await page.locator("#sh-back").click();

  await page.fill("#sh-q", "Notes");
  await page.locator("#sh-menu-list .row", { hasText: "Notes" }).click({ button: "right" });
  await page.locator("#sh-ctx [data-a=move]").click();
  await page.locator(".row.placing", { hasText: "Notes" }).waitFor();
  const path0 = await page.locator("#sh-move-path").innerText();
  const cwd = await page.locator(".sh-move-card").getAttribute("data-cwd");
  ok(path0 === "Start menu" && cwd === "", "picker at the root does not open in Engineers and Systems: " + path0);
  ok(await page.locator(".sh-move .row.folder", { hasText: "Engineers and Systems" }).count() === 1, "destination preview lists that folder");
  ok((await page.locator(".sh-move .row.placing").count()) === 1, "preview shows the item in the destination");
  const before = await page.locator(".sh-move .row").allInnerTexts();
  const place = await page.locator(".row.placing").boundingBox();
  await page.mouse.move(place.x + 24, place.y + place.height / 2);
  await page.mouse.down();
  await page.mouse.move(place.x + 24, place.y + place.height / 2 + 90, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(40);
  const after = await page.locator(".sh-move .row").allInnerTexts();
  ok(after.join("|") !== before.join("|"), "drag moves the preview item");
  const down = page.locator(".sh-move [data-a=down]");
  if (await down.isEnabled()) await down.click();
  await shotAt(page, "move-picker");
  await page.locator(".sh-move [data-a=ok]").click();
  await page.waitForSelector(".sh-move", { state: "detached" });
  await page.waitForTimeout(80);
  const notes = await page.evaluate(() => window.__apps.find((a) => a.name === "Notes"));
  ok(notes && Array.isArray(notes.shelf) && notes.shelf.length === 0, "placing at the root stores an empty shelf");
  const saved = await page.evaluate(() => window.__store.local[JSON.stringify(["shell", "order"])]);
  ok(saved && Array.isArray(saved[""]) && saved[""].some((id) => id.indexOf("notes") >= 0), "order list is stored per folder");

  await page.fill("#sh-q", "");
  await page.locator("#sh-menu-list .row[data-group=app]").first().waitFor();
  const groupsBefore = await page.evaluate(() => [...document.querySelectorAll("#sh-menu-list .row")].map((el) => el.dataset.group));
  ok(groupsBefore.indexOf("folder") >= 0 && groupsBefore.indexOf("app") > groupsBefore.lastIndexOf("folder"), "folders stay before apps");
  const namesBefore = await page.locator("#sh-menu-list .row[data-group=app]").allInnerTexts();
  const app = await page.locator("#sh-menu-list .row[data-group=app]").first().boundingBox();
  await page.mouse.move(app.x + 28, app.y + app.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(560);
  await page.mouse.move(app.x + 28, app.y + app.height + 36, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  const namesAfter = await page.locator("#sh-menu-list .row[data-group=app]").allInnerTexts();
  ok(namesAfter.join("|") !== namesBefore.join("|"), "long-press drag reorders Start items: " + namesBefore.join(",") + " -> " + namesAfter.join(","));
  const groupsAfter = await page.evaluate(() => [...document.querySelectorAll("#sh-menu-list .row")].map((el) => el.dataset.group));
  ok(groupsAfter.indexOf("app") > groupsAfter.lastIndexOf("folder"), "reorder stays inside the app group");
  await shotAt(page, "start-reorder");
  await page.locator("#sh-menu-list .row[data-group=app]").first().click({ button: "right" });
  await page.locator("#sh-ctx.on").waitFor();
  ok(!/Select text/.test(await page.locator("#sh-ctx").innerText()), "app menu has no Select text");
  await page.keyboard.press("Escape");
  const held = await page.evaluate(async () => {
    const host = document.createElement("p");
    host.id = "hold-text";
    host.textContent = "Select this sentence from the press.";
    host.style.cssText = "position:fixed;left:20px;top:140px;z-index:80;margin:0;padding:10px 12px;font:20px/1.4 sans-serif;background:#fff;color:#111";
    document.body.appendChild(host);
    const r = host.getBoundingClientRect();
    const x0 = r.left + 14, y = r.top + r.height / 2, x1 = r.right - 14;
    let menus = 0;
    const onMenu = () => { menus++; };
    document.addEventListener("contextmenu", onMenu, true);
    host.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 9, button: 0, buttons: 1, clientX: x0, clientY: y, isPrimary: true }));
    await new Promise((res) => setTimeout(res, 520));
    host.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 9, button: 0, buttons: 1, clientX: x1, clientY: y, isPrimary: true }));
    host.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 9, button: 0, buttons: 0, clientX: x1, clientY: y, isPrimary: true }));
    document.removeEventListener("contextmenu", onMenu, true);
    const s = getSelection();
    const text = s ? s.toString() : "";
    const collapsed = !s || s.isCollapsed;
    const ctxOn = document.getElementById("sh-ctx").classList.contains("on");
    host.remove();
    return { menus, text, ctxOn, collapsed };
  });
  ok(held.menus === 0 && !held.ctxOn && !held.collapsed && held.text.length > 4, "hold+drag selects text and shows no menu: " + JSON.stringify(held));
  const selbar = await page.evaluate(async () => {
    const host = document.createElement("p");
    host.id = "hold-copy";
    host.textContent = "Copy this sentence from the press.";
    host.style.cssText = "position:fixed;left:20px;top:240px;z-index:80;margin:0;padding:10px 12px;font:20px/1.4 sans-serif;background:#fff;color:#111";
    document.body.appendChild(host);
    const drag = async () => {
      const r = host.getBoundingClientRect();
      const y = r.top + r.height / 2, x0 = r.left + 8, x1 = r.right - 8;
      host.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 11, button: 0, buttons: 1, clientX: x0, clientY: y, isPrimary: true }));
      await new Promise((res) => setTimeout(res, 520));
      host.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 11, button: 0, buttons: 1, clientX: x1, clientY: y, isPrimary: true }));
      host.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 11, button: 0, buttons: 0, clientX: x1, clientY: y, isPrimary: true }));
      await new Promise((res) => setTimeout(res, 40));
    };
    await drag();
    const bar = document.querySelector("[data-lt-selbar]");
    const label = bar ? bar.innerText.trim() : "";
    const above = !!(bar && getSelection().rangeCount && getSelection().getRangeAt(0).getBoundingClientRect().top >= bar.getBoundingClientRect().bottom - 2) /* above the words, not their padding */;
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse", clientX: 4, clientY: 4, button: 0 }));
    const hidden = !document.querySelector("[data-lt-selbar]");
    await drag();
    let execRet = null, clipCalled = false, clipText = "";
    const origExec = document.execCommand.bind(document);
    document.execCommand = function (cmd) {
      const ret = origExec.apply(document, arguments);
      if (cmd === "copy") execRet = ret;
      return ret;
    };
    const clip = navigator.clipboard;
    const mark = (t) => { clipCalled = true; clipText = String(t || ""); return Promise.resolve(); };
    if (clip) clip.writeText = mark;
    else navigator.clipboard = { writeText: mark };
    const btn = document.querySelector("[data-lt-selbar] button");
    if (btn) {
      const br = btn.getBoundingClientRect();
      const x = br.left + br.width / 2, y = br.top + br.height / 2;
      btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 12, button: 0, buttons: 1, clientX: x, clientY: y, isPrimary: true }));
      btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 12, button: 0, buttons: 0, clientX: x, clientY: y, isPrimary: true }));
    }
    const gone = !document.querySelector("[data-lt-selbar]");
    host.remove();
    return { label, above, hidden, execRet, clipCalled, clipText, gone, hadBtn: !!btn };
  });
  ok(selbar.label === "Copy" && selbar.above && selbar.hidden && selbar.hadBtn && selbar.gone && (selbar.execRet === true || (selbar.clipCalled && selbar.clipText.length > 4)), "hold+drag shows Copy bar; tap copies; outside tap hides: " + JSON.stringify(selbar));
  ok(!errors.length, "no page errors: " + errors.join(" | "));
} catch (e) {
  console.error(e);
  fail++;
  await page.screenshot({ path: shot + "/fail-shell.png" }).catch(() => {});
} finally {
  await page.close();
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
const gate = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "en-US" });
const gerr = [];
// hub/glass.js is a link file; where links are not kept it is only a path, and says so once.
gate.on("pageerror", (e) => { if (!/regular expression flags/.test(e.message)) gerr.push(e.message); });
try {
  await gate.goto(origin, { waitUntil: "domcontentloaded" });
  await gate.waitForSelector("#g-build");
  await gate.waitForFunction(() => /ABI\s+\d+/.test(document.getElementById("g-build").textContent || ""));
  const line = await gate.locator("#g-build").innerText();
  ok(/Electronic United System · PoC 2\.1 · build web · ABI \d+/.test(line), "login footer: " + line);
  const pe = await gate.evaluate(() => getComputedStyle(document.getElementById("g-build")).pointerEvents);
  ok(pe === "none", "login footer is not interactive");
  for (const [w, h] of SIZES) {
    await gate.setViewportSize({ width: w, height: h });
    await gate.waitForTimeout(30);
    const box = await gate.evaluate(() => {
      document.getElementById("go").scrollIntoView({ block: "nearest" });
      const f = document.getElementById("g-build").getBoundingClientRect();
      const c = document.getElementById("go").getBoundingClientRect();
      return { fy: f.top, cy: c.bottom, fx: f.left, fw: f.width, cw: c.width };
    });
    ok(box.fy >= box.cy - 1, w + " the version line never covers the button");
    await gate.screenshot({ path: shot + "/login-footer-" + w + ".png" });
  }
  await gate.setViewportSize({ width: 390, height: 844 });
  await gate.evaluate(() => {
    window.__tids = [];
    LT.deriveIdentity = (answers, tid) => new Promise((resolve, reject) => {
      window.__tids.push(tid);
      window.__release = () => reject(new Error("stopped"));
    });
  });
  await gate.fill("#q1", "ada");
  await gate.fill("#q2", "ada");
  await gate.fill("#q3", "Secret");
  await gate.fill("#tid", "");
  await gate.click("#go");
  await gate.waitForFunction(() => document.getElementById("go").getAttribute("aria-busy") === "true");
  ok((await gate.locator("#go-lab").innerText()) === "Creating your identity…", "create shows a busy label");
  ok((await gate.locator("#go .g-spin").count()) === 1, "one spinner");
  await gate.locator("#go").click({ force: true });
  ok((await gate.locator("#go .g-spin").count()) === 1, "a second tap does not add a spinner");
  const tid = await gate.evaluate(() => window.__tids[0]);
  ok(/^guest-[0-9a-f]{8}@eus$/.test(tid || ""), "empty TraceID becomes " + tid);
  ok((await gate.evaluate(() => window.__tids.length)) === 1, "double submit does not derive twice");
  for (const [w] of SIZES) {
    await gate.setViewportSize({ width: w, height: SIZES.find((s) => s[0] === w)[1] });
    await gate.screenshot({ path: shot + "/creating-" + w + ".png" });
  }
  await gate.evaluate(() => window.__release());
  await gate.waitForFunction(() => !document.getElementById("go").disabled);
  ok((await gate.locator("#go-lab").innerText()) === "Create", "error restores the button");
  ok(/stopped/.test(await gate.locator("#err").innerText()), "error text is shown");
  await gate.evaluate(() => {
    window.__tids = [];
    LT.deriveIdentity = (answers, tid) => new Promise((resolve, reject) => {
      window.__tids.push(tid);
      window.__release = () => reject(new Error("stopped"));
    });
  });
  await gate.fill("#tid", "ada@home");
  await gate.click("#go");
  await gate.waitForFunction(() => (window.__tids || []).length === 1);
  ok((await gate.evaluate(() => window.__tids[0])) === "ada@home", "a typed TraceID is kept");
  await gate.evaluate(() => window.__release && window.__release());
  ok(!gerr.length, "no gate errors: " + gerr.join(" | "));
} catch (e) {
  console.error(e);
  fail++;
  await gate.screenshot({ path: shot + "/fail-gate.png" }).catch(() => {});
} finally {
  await browser.close();
  server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
