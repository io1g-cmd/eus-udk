// node test/wt-ext.mjs — chat actions, scope, Me page, contact page.
import { mkdirSync, readFileSync } from "fs";
import { createServer } from "http";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "hub/worldtalk.js"), "utf8");
const socSrc = readFileSync(join(root, "core/social.js"), "utf8");
const shotDir = "/tmp/wt-ext/shots";
mkdirSync(shotDir, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };

function extractFn(text, name) {
  const key = "function " + name + "()";
  const start = text.indexOf(key);
  if (start < 0) throw new Error("missing " + name);
  let i = text.indexOf("{", start);
  let depth = 0;
  let q = "";
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === "\\") { i++; continue; }
      if (c === q) q = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { q = c; continue; }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (!depth) return text.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}
const actSrc = readFileSync(join(root, "core/action.js"), "utf8"), actions = (0, eval)("(" + extractFn(actSrc, "__chat_actions") + ")")();
const desk = (0, eval)("(" + extractFn(src, "__wt_desk") + ")")();
const sketch = { id: "sketchpad", label: "Sketch pad", icon: "✎", scope: "group", open: { path: ["hub", "sketch"], cmd: "share" } };
const ping = { id: "ping", label: "Ping", icon: "✦", scope: "direct", open: { path: ["hub", "ping"], cmd: "go" } };
const trust = { signed: true, installed: true };
ok(actions.acceptManifest({ chatAction: sketch }, trust).ok, "a signed manifest registers");
ok(actions.acceptManifest({ chatAction: Object.assign({}, sketch, { id: "form" }) }, trust).reason === "reserved", "a third party cannot take a built-in id");
ok(actions.acceptManifest({ chatAction: sketch }, { signed: false, installed: true }).reason === "untrusted", "an unsigned app is ignored");
ok(actions.acceptCall(ping, { installed: false, signed: false }).reason === "untrusted", "an app that is not installed cannot register");
ok(actions.acceptCall(Object.assign({}, ping, { id: "help" }), trust).reason === "reserved", "a call cannot spoof Remote help");
ok(actions.acceptCall(Object.assign({}, ping, { id: "view" }), trust).ok, "view is not a reserved chat action");
ok(actions.acceptCall(Object.assign({}, ping, { id: "meeting" }), trust).ok, "meeting is not a reserved chat action");
const both = actions.merge(actions.builtins(), [sketch, ping]);
const direct = actions.visible(both, "direct").map((a) => a.id);
const group = actions.visible(both, "group").map((a) => a.id);
ok(direct.includes("help") && direct.includes("share") && direct.includes("ping") && !direct.includes("sketchpad") && !direct.includes("view"), "direct keeps Share screen and Remote help flat, plus a direct action");
ok(group.includes("sketchpad") && group.includes("form") && !group.includes("help") && !group.includes("share") && !group.includes("ping"), "a group hides direct-only actions");
ok(desk.formFits(desk.templates().find((t) => t.id === "survey"), "group"), "a survey fits a group");
ok(!desk.formFits(desk.templates().find((t) => t.id === "consent"), "group"), "the consent template is direct only");

const A = "a".repeat(64), B = "b".repeat(64);
const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end("<!doctype html><html><head><title>wt</title></head><body></body></html>");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port + "/";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "en-US" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const store = new Map();
store.set(["profile", "ann", A, "to", "bob", B].join("\n"), [{ id: "hi", ts: 5, text: "hello" }]);
store.set(["profile", "bob", B, "to", "ann", A].join("\n"), [{ id: "go1", ts: 6, text: JSON.stringify({ wt: "remote.go", scope: "eus" }) }]);
await page.exposeFunction("wtBusFeed", async (path) => store.get((path || []).join("\n")) || []);
await page.exposeFunction("wtBusPost", async (row) => {
  const k = (row.path || []).join("\n");
  const list = store.get(k) || [];
  list.push({ id: row.id, ts: row.ts, text: row.text });
  store.set(k, list);
});
try {
  await page.goto(origin);
  await page.evaluate(({ src, actSrc, socSrc, A, B }) => {
    const json = new Map();
    json.set(["profile", "ann", A, "config", "worldtalk"].join("\n"), {
      seededMe: true,
      groups: {},
      favorites: [{ id: "f1", from: B, ts: 9, text: "saved line" }],
    });
    window.LT = window.LT || {};
    LT.PATHS = { PROFILE: ["profile"] };
    LT.USER_ROOTS = [["hub"], ["profile"]];
    LT.FOUNDATION = { tid: "foundation@myeus", pub: "d".repeat(64) };
    LT.TO_SEG = "to";
    LT.FOLLOW_TAGS = ["follow"];
    LT.isThreadTag = () => false;
    LT.threadTag = () => "t";
    LT.ui = { choice: async () => "deny" };
    LT.Place = { scope: () => ({}), save() {}, label: () => "", text: () => "", key: () => "", match: () => false, load: async () => ({}), resolve: async () => ({}), picker: async () => null };
    LT.registerApp = (n, fn) => { window.__app = fn; };
    (0, eval)(src);
    const menu = [
      { name: "worldtalk", path: ["hub", "worldtalk"], shelf: [] },
      { name: "agents", path: ["hub", "poc", "agents"], shelf: [] },
      { name: "market", path: ["hub", "poc", "market"], shelf: [] },
      { name: "library", path: ["hub", "library"], shelf: ["Engineers and Systems"] },
      { name: "Sketch", path: ["hub", "sketch"], shelf: [] },
      { name: "Ping", path: ["hub", "ping"], shelf: [] },
    ];
    const about = {
      "hub/poc/agents": "Asks, offers, rides and deliveries near you",
      "hub/poc/market": "Buy and sell near you",
      "hub/sketch": "A page for drawing",
      "hub/library": "Shelves of books",
      "hub/ping": "A small ping",
    };
    const chat = {
      "hub/sketch": { id: "sketchpad", label: "Sketch pad", icon: "✎", scope: "group", open: { path: ["hub", "sketch"], cmd: "share" } },
      "hub/ping": { id: "ping", label: "Ping", icon: "✦", scope: "direct", open: { path: ["hub", "ping"], cmd: "go" } },
    };
    let n = 0;
    const kernel = {
      id: { pubHex: A, traceid: "ann" },
      env: {},
      appStatePath: () => ["profile", "ann", A, "config", "worldtalk"],
      svc(ns, api) { if (api) { window.__svc = window.__svc || {}; window.__svc[ns] = api; } },
      listMenu: async () => menu,
      pushClaim() { return Promise.resolve(); },
      on() { return () => {}; },
      peer: { on() { return () => {}; }, send() { return Promise.resolve(); } },
      post: async (path, text) => ({ msgId: "m" + (++n), delivered: true, path, text }),
      feed: (path) => window.wtBusFeed(path),
      call: async (ref, arg) => {
        window.__calls = window.__calls || [];
        window.__calls.push(ref);
        if (ref === "people.directory") return { people: [{ pub: B, tid: "bob", traceid: "bob", tags: ["friend"] }] };
        if (ref === "people.tags" || ref === "people.tagsOf") return ref === "people.tags" ? [] : ["friend"];
        if (ref === "people.incoming") return [];
        if (ref === "people.impressions") return {};
        if (ref === "people.introduced") return { groups: [] };
        if (ref === "net.dotOf") return { color: "gray" };
        if (ref === "key.held") return [{ ok: true, role: "remote", iss: B, can: ["view"] }];
        if (ref === "pkg.info") {
          const path = (arg && arg.path) || [];
          const key = path.join("/");
          return { name: path[path.length - 1], description: about[key] || "", icon: "" };
        }
        if (ref === "shell.fullscreen") return { kiosk: false };
        if (ref === "worldtalk.registerAction" && window.__svc && window.__svc.worldtalk) return window.__svc.worldtalk.registerAction(arg);
        return null;
      },
      db: {
        resolveJSON: async (path) => json.get((path || []).join("\n")) || null,
        writeJSON: async (path, val) => { json.set((path || []).join("\n"), val); },
        resolve: async () => null,
        write: async () => {},
        meta: async (path) => {
          const key = (path || []).join("/");
          return chat[key] ? { name: key, chatAction: chat[key] } : null;
        },
        inspect: async (path) => {
          const key = (path || []).join("/");
          return chat[key] ? { own: { hash: "abc" }, claims: [] } : { own: null, claims: [] };
        },
      },
      trust: {
        pathTagsFor: async () => null,
        setPathTags: async () => {},
        chatRoot: async (pub, tid) => ["profile", "ann", A, "to", tid || "bob", pub],
        peerInfo: async () => null,
      },
      ledger: { childrenOf: async () => [] },
    };
    (0, eval)(actSrc); (0, eval)(socSrc); LT.Action.mount(kernel); LT.Social.mount(kernel); const base = kernel.call; kernel.call = async (ref, arg) => { const [ns, m] = String(ref).split("."); if (ns === "action" || ns === "social") { (window.__calls = window.__calls || []).push(ref); return window.__svc[ns][m](arg); } return base(ref, arg); };
    window.__kernel = kernel;
    document.body.innerHTML = '<div id="app" style="width:390px;height:844px;position:relative"></div>';
    window.__app(kernel, document.getElementById("app"), LT);
  }, { src, actSrc, socSrc, A, B });
  await page.waitForSelector(".wt-row", { timeout: 8000 });
  await page.locator(".wt-row[data-pub='" + B + "']").click();
  ok(!(await page.evaluate(() => (window.__calls || []).includes("remote.share"))), "remote.go waits for the share button");
  await page.getByRole("button", { name: "Share my screen" }).click();
  ok(await page.evaluate(() => (window.__calls || []).includes("remote.share")), "sharing starts only from the button");
  await page.locator("#wt-plus").click();
  await page.locator("[data-att=help]").waitFor();
  const directTiles = await page.evaluate(() => [...document.querySelectorAll("#wt-attach .wt-attach-grid [data-att]")].map((b) => b.getAttribute("data-att")));
  ok(directTiles.includes("ping") && directTiles.includes("help") && directTiles.includes("share") && directTiles.includes("form") && !directTiles.includes("sketchpad") && !directTiles.includes("view") && !directTiles.includes("meeting"), "direct + panel keeps Remote help flat and hides the group action — " + directTiles.join(","));
  await page.screenshot({ path: shotDir + "/plus-direct.png" });
  await page.locator("[data-att=help]").click();
  ok(await page.evaluate(() => (window.__calls || []).includes("remote.view")), "a remote grant makes the same Remote help tile view that node");
  await page.locator("[data-tab=contacts]").click();
  await page.locator(".wt-row[data-pub='" + B + "']").click();
  await page.locator("#wt-profile-msg").waitFor();
  ok(await page.locator("#wt-profile-view").count() === 0 && !/View screen/.test(await page.locator(".wt-scroll").innerText()), "the contact page has no remote button");
  await page.locator("[data-tab=me]").click();
  await page.locator("#wt-me-apps").waitFor();
  const fixed = await page.locator("#wt-me-fixed").innerText();
  ok(/Agents/.test(fixed) && /Asks, offers, rides and deliveries near you/.test(fixed) && /Market/.test(fixed) && /Buy and sell near you/.test(fixed), "Me prints Agents and Market in the hand-made style");
  const me = await page.locator("#wt-me-apps").innerText();
  ok(/Sketch/.test(me) && /Ping/.test(me) && !/Agents/.test(me) && !/Market/.test(me) && !/Library/.test(me) && !/WorldTalk/.test(me), "apps under Agents and Market mirror the Start root — " + me.replace(/\s+/g, " "));
  const order = await page.evaluate(() => [...document.querySelectorAll("#wt-me-fixed [data-set], #wt-me-apps [data-set]")].map((b) => b.getAttribute("data-set")));
  ok(order.join(",") === "app:agents,app:market,app:hub/sketch,app:hub/ping", "Agents and Market stay above the Start-root list — " + order.join(","));
  await page.screenshot({ path: shotDir + "/me-page.png" });
  await page.locator("[data-set=favorites]").click();
  await page.locator("#wt-fav-list .wt-row").click();
  ok(/saved line/.test(await page.locator("[data-fav-open]").innerText()), "tap opens a favorite");
  await page.locator("[data-fav-open] [data-cancel]").click();
  await page.locator("#wt-fav-list .wt-row").dispatchEvent("contextmenu");
  ok(await page.locator("[data-fav-menu] [data-open]").count() === 1 && await page.locator("[data-fav-menu] [data-copy]").count() === 1 && await page.locator("[data-fav-menu] [data-del]").count() === 1, "a favorite menu offers open, copy, and delete");
  page.once("dialog", (d) => d.dismiss());
  await page.locator("[data-fav-menu] [data-del]").click();
  ok(await page.locator("#wt-fav-list .wt-row").count() === 1, "delete asks before it removes a favorite");
  ok(!errors.length, "no page errors: " + errors.join(" | "));
} catch (e) {
  console.error(e);
  await page.screenshot({ path: shotDir + "/ext-fail.png" }).catch(() => {});
  fail++;
}
await browser.close();
server.close();
console.log("wt-ext: " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
