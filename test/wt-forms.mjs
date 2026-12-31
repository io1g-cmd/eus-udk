// node test/wt-forms.mjs — form v3 across three identities.
import { mkdirSync, readFileSync } from "fs";
import { createServer } from "http";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wtSrc = readFileSync(join(root, "hub/worldtalk.js"), "utf8");
const actSrc = readFileSync(join(root, "core/action.js"), "utf8");
const socSrc = readFileSync(join(root, "core/social.js"), "utf8");
const shotDir = "/tmp/wt-ext/shots";
mkdirSync(shotDir, { recursive: true });
const A = "a".repeat(64), B = "b".repeat(64), C = "c".repeat(64);
const GID = "aabbccddeeff";
const store = new Map();
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
function push(path, text, ts) {
  const k = path.join("\n");
  const list = store.get(k) || [];
  list.push({ id: "s" + list.length, ts, text });
  store.set(k, list);
}
push(["profile", "ann", A, "to", "bob", B], "hello", 5);

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end("<!doctype html><html><head><title>wt</title></head><body></body></html>");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port + "/";
const browser = await chromium.launch({ headless: true });

function members() {
  return [
    { tid: "ann", pub: A },
    { tid: "bob", pub: B },
    { tid: "cam", pub: C },
  ];
}
async function boot(page, me) {
  const others = [
    { pub: A, tid: "ann" },
    { pub: B, tid: "bob" },
    { pub: C, tid: "cam" },
  ].filter((p) => p.pub !== me.pub);
  await page.exposeFunction("wtBusFeed", async (path) => (store.get((path || []).join("\n")) || []).map((r) => Object.assign({}, r)));
  await page.exposeFunction("wtBusPost", async (row) => {
    const k = (row.path || []).join("\n");
    const list = store.get(k) || [];
    list.push({ id: row.id, ts: row.ts, text: row.text });
    store.set(k, list);
    return true;
  });
  await page.goto(origin);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(({ wtSrc, actSrc, socSrc, me, others, GID }) => {
    const json = new Map();
    json.set(["profile", me.tid, me.pub, "config", "worldtalk"].join("\n"), {
      seededMe: true,
      groups: {
        [GID]: {
          name: "Trio",
          owner: { tid: "ann", pub: "a".repeat(64) },
          members: [
            { tid: "ann", pub: "a".repeat(64) },
            { tid: "bob", pub: "b".repeat(64) },
            { tid: "cam", pub: "c".repeat(64) },
          ],
          joinedAt: 1,
        },
      },
    });
    window.LT = window.LT || {};
    LT.PATHS = { PROFILE: ["profile"] };
    LT.USER_ROOTS = [["hub"], ["profile"]];
    LT.FOUNDATION = { tid: "foundation@myeus", pub: "d".repeat(64) };
    LT.TO_SEG = "to";
    LT.FOLLOW_TAGS = ["follow"];
    LT.isThreadTag = (t) => t === "chat";
    LT.threadTag = (pub) => "t" + String(pub || "").slice(0, 8);
    LT.ui = { choice: async () => "allow", alert: () => {}, prompt: async () => "" };
    LT.Place = { scope: () => ({}), save() {}, label: () => "", text: () => "", key: () => "", match: () => false, load: async () => ({}), resolve: async () => ({}), picker: async () => null };
    LT.registerApp = (name, fn) => { window.__app = fn; };
    (0, eval)(wtSrc);
    let n = 0;
    const kernel = {
      id: { pubHex: me.pub, traceid: me.tid },
      env: {},
      appStatePath: () => ["profile", me.tid, me.pub, "config", "worldtalk"],
      svc(ns, api) { if (api) window.__svc = window.__svc || {}; if (api) window.__svc[ns] = api; },
      listMenu: async () => [],
      pushClaim() { return Promise.resolve(); },
      on(ev, cb) { if (ev === "post") window.__onPost = cb; return () => {}; },
      peer: { on() { return () => {}; }, send() { return Promise.resolve(); } },
      post: async (path, text) => {
        const row = { id: "m" + (++n) + me.pub.slice(0, 2), ts: Date.now(), text, path };
        return window.wtBusPost(row).then(() => ({ msgId: row.id, delivered: true }));
      },
      feed: (path) => window.wtBusFeed(path),
      call: async (ref, arg) => {
        if (ref === "people.directory") return { people: others.map((p) => ({ pub: p.pub, tid: p.tid, traceid: p.tid, tags: ["friend"] })) };
        if (ref === "people.tagsOf") return ["friend"];
        if (ref === "people.tags") return [];
        if (ref === "people.incoming") return [];
        if (ref === "people.impressions") return {};
        if (ref === "people.introduced") return { groups: [] };
        if (ref === "people.circle") return null;
        if (ref === "net.dotOf") return { color: "gray" };
        if (ref === "key.held") return [];
        if (ref === "shell.fullscreen") return { kiosk: false };
        if (ref === "device.copy") { window.__copy = arg; return true; }
        return null;
      },
      db: {
        resolveJSON: async (path) => json.get((path || []).join("\n")) || null,
        writeJSON: async (path, val) => { json.set((path || []).join("\n"), val); },
        resolve: async () => null,
        write: async () => {},
        meta: async () => null,
        inspect: async () => ({ own: null, claims: [] }),
      },
      trust: {
        pathTagsFor: async () => null,
        setPathTags: async () => {},
        chatRoot: async (pub, tid) => ["profile", me.tid, me.pub, "to", tid || "", pub],
        peerInfo: async () => null,
      },
      ledger: { childrenOf: async () => [] },
      canRun: async () => false,
    };
    document.documentElement.style.height = "100%";
    document.body.style.margin = "0";
    document.body.style.height = "100%";
    document.body.innerHTML = '<div id="app" style="height:100%;position:relative"></div>';
    const svcs = {}, put = kernel.svc; kernel.svc = (ns, api, d) => { if (ns === "action" || ns === "social") svcs[ns] = api; else if (put) put.call(kernel, ns, api, d); }; if (!kernel.listMenu) kernel.listMenu = async () => []; (0, eval)(actSrc); (0, eval)(socSrc); LT.Action.mount(kernel); LT.Social.mount(kernel); const base = kernel.call; kernel.call = async (ref, arg) => { const [ns, m] = String(ref).split("."); if (ns === "action" || ns === "social") return svcs[ns][m](arg); return base(ref, arg); };
    window.__app(kernel, document.getElementById("app"), LT);
  }, { wtSrc, actSrc, socSrc, me, others, GID });
  await page.waitForSelector(".wt-row", { timeout: 8000 });
}
async function shot(page, name) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: shotDir + "/" + name + ".png" });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.screenshot({ path: shotDir + "/" + name + "-320.png" });
  await page.setViewportSize({ width: 390, height: 844 });
}
async function ping(page) {
  await page.evaluate(() => window.__onPost && window.__onPost({ claim: { pub: "00", path: ["x"] }, msg: { text: "" }, notify: false }));
}

const errors = [];
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US" });
const ann = await ctx.newPage();
const bob = await ctx.newPage();
const cam = await ctx.newPage();
for (const p of [ann, bob, cam]) p.on("pageerror", (e) => errors.push(String(e)));
try {
  await boot(ann, { pub: A, tid: "ann" });
  await boot(bob, { pub: B, tid: "bob" });
  await boot(cam, { pub: C, tid: "cam" });

  await ann.locator(".wt-row[data-pub='" + B + "']").click();
  await ann.locator("#wt-plus").click();
  await shot(ann, "plus-direct");
  await ann.locator("[data-att=form]").click();
  await ann.locator("[data-form-sheet] [data-title]").waitFor();
  await ann.locator("[data-template=rsvp]").click();
  await shot(ann, "composer");
  ok(await ann.locator("[data-pick=guided]").count() === 0, "the type picker is closed until Add a field");
  await ann.locator("[data-add]").click();
  ok(await ann.locator("[data-pick=guided]").count() === 1, "direct chat offers guided capture");
  await ann.locator("[data-preview]").click();
  ok(/RSVP/.test(await ann.locator("[data-preview-body]").innerText()), "preview shows the form before send");
  await ann.locator("[data-back]").click();
  await ann.locator("[data-title]").fill("RSVP edited");
  await ann.locator("[data-form-sheet] [data-submit]").click();
  await ann.locator("[data-form-id]").first().waitFor();
  const posted = [...store.values()].flat().map((r) => { try { return JSON.parse(r.text); } catch (e) { return null; } }).find((j) => j && j.wt === "form");
  ok(posted && posted.v === 3 && posted.title === "RSVP edited", "preview, back, then send uses the edited form");
  const senderCard = await ann.locator("[data-form-id]").first().innerText();
  ok(!/not a contact|非聯絡人|非联系人/.test(senderCard), "the sender does not see a non-contact warning — " + senderCard);
  await ping(bob);
  await bob.locator(".wt-row[data-pub='" + A + "']").click();
  await bob.locator("[data-desk=form] button").click();
  await bob.locator("[data-form-sheet] .wt-form-who").waitFor();
  await shot(bob, "receiver-sheet");
  const who = await bob.locator(".wt-form-who").innerText();
  ok(/Who receives this: only/.test(who), "the receiver is told who gets the answers — " + who);
  ok(await bob.locator("[data-submit]").isDisabled(), "a form does not submit by itself");
  await bob.locator("[data-form-sheet] input[type=text]").fill("Bob");
  await bob.locator("[data-form-sheet] input[type=radio]").first().check();
  await bob.locator("[data-form-sheet] [data-submit]").click();
  await bob.locator("[data-desk=form\\.reply]").waitFor({ timeout: 8000 });
  await ping(ann);
  await ann.locator("[data-form-status]").waitFor();
  await ann.waitForFunction(() => /Submitted/.test((document.querySelector("[data-form-status]") || {}).textContent || ""));
  ok(!/not a contact/.test(await ann.locator("[data-form-id]").first().innerText()), "tracking still has no stranger warning");
  await ann.locator("[data-desk=form] button").click();
  await ann.locator("[data-track]").waitFor();
  await shot(ann, "sender-tracking");
  const track = await ann.locator("[data-track]").innerText();
  ok(/bob/.test(track) && /Submitted/.test(track), "the sender sees that bob submitted — " + track);

  await ann.locator("[data-track] [data-cancel]").click();
  await ann.locator("#wt-back").click();
  await ann.locator(".wt-row[data-gid='" + GID + "']").click();
  await ann.locator("#wt-plus").click();
  await shot(ann, "plus-group");
  const groupTiles = await ann.evaluate(() => [...document.querySelectorAll("#wt-attach .wt-attach-grid [data-att]")].map((b) => b.getAttribute("data-att")));
  ok(groupTiles.includes("form") && !groupTiles.includes("help") && !groupTiles.includes("share"), "a group hides direct-only share and remote help — " + groupTiles.join(","));
  await ann.locator("[data-att=form]").click();
  await ann.locator("[data-add]").click();
  ok(await ann.locator("[data-pick=guided]").count() === 0 && await ann.locator("[data-pick=identity]").count() === 0, "a group composer hides guided capture and identity photos");
  await ann.locator("[data-template=survey]").click();
  await ann.locator("[data-audience]").check();
  await ann.locator("[data-form-sheet] [data-submit]").click();
  await ann.locator("[data-form-id]").first().waitFor();
  await ping(bob);
  await ping(cam);
  await bob.locator("#wt-back").click();
  await bob.locator(".wt-row[data-gid='" + GID + "']").click();
  await bob.locator("[data-desk=form] button").click();
  await bob.locator("[data-form-sheet] input[type=radio]").nth(0).check();
  await bob.locator("[data-form-sheet] [data-submit]").click();
  await cam.locator(".wt-row[data-gid='" + GID + "']").click();
  await cam.locator("[data-desk=form] button").click();
  await cam.locator("[data-form-sheet] input[type=radio]").nth(1).check();
  await cam.locator("[data-form-sheet] [data-submit]").click();
  await ping(ann);
  await ann.waitForFunction(() => /Submitted 2/.test((document.querySelector("[data-form-status]") || {}).textContent || ""), null, { timeout: 8000 });
  await ann.locator("[data-desk=form] button").click();
  await ann.locator("[data-track] [data-summary]").first().waitFor();
  await shot(ann, "group-summary");
  const summary = await ann.locator("[data-track]").innerText();
  ok(/A 1/.test(summary) && /B 1/.test(summary), "the sender sees a choice summary for two people — " + summary);
  const sheetCancel = ann.locator("[data-form-sheet] [data-cancel]");
  if (await sheetCancel.count()) await sheetCancel.first().click();
  await ann.locator("#wt-in").fill("hello group");
  await ann.locator("#wt-send").click();
  const said = ann.locator(".wt-bubble", { hasText: "hello group" });
  await said.first().waitFor();
  await said.first().dispatchEvent("contextmenu");
  await ann.locator("#wt-msg-reply").click();
  ok(/hello group/.test(await ann.locator("#wt-reply-text").innerText()), "reply works in a group thread");
  await ann.locator("#wt-in").fill("noted");
  await ann.locator("#wt-send").click();
  await ann.locator(".wt-quote", { hasText: "hello group" }).waitFor();
  const repliesOnGroup = await cam.evaluate(() => [...document.querySelectorAll("[data-desk='form.reply']")].length);
  ok(repliesOnGroup >= 1, "answers marked visible to the group show up there");
  ok(!errors.length, "no page errors: " + errors.join(" | "));
} catch (e) {
  console.error(e);
  await ann.screenshot({ path: shotDir + "/forms-fail.png" }).catch(() => {});
  fail++;
}
await browser.close();
server.close();
console.log("wt-forms: " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
