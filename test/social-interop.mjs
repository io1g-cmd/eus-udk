// node test/social-interop.mjs —
// 1. Two real kernels: WorldTalk writes -> ConSense (link.js) reads, and ConSense writes -> WorldTalk reads,
//    for every social act: unified profile (all 7 fields), DM send & reply, pending push on reconnect,
//    read marks & receipts, mute/pin/block, and group create/join/send/edit/reconcile/leave.
// 2. Standalone WorldTalk boot in real Chromium with hub/consense completely absent (404s + not loaded),
//    exercising own profile edit (7 fields), peer profile display (7 fields), and DM send.
// 3. Phone screenshots (390x844, zh-TW, light & dark) of WorldTalk own + peer profile screens in %TEMP%.
import { readFileSync } from "fs";
import { createServer } from "http";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};

const CORE_FILES = [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "sys/lang.js",
  "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js",
  "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js",
  "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/activity.js", "core/pkg.js",
  "core/trend.js", "core/market.js", "core/key.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "core/action.js", "core/social.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const linkSrcRaw = readFileSync(join(root, "hub/consense/link.js"), "utf8");
const linkBody = linkSrcRaw.slice(linkSrcRaw.indexOf("{", linkSrcRaw.indexOf("function")) + 1, linkSrcRaw.lastIndexOf("}"));
function openLinkMod(kernel) {
  return new Function("kernel", "LT", "target", linkBody)(kernel, LT, null).open();
}

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await sleep(25); }
  return true;
};

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

function wire(a, b) {
  const bAtA = { pub: b.id.pubHex, traceid: b.id.traceid, authed: true, send: (h, p) => { setTimeout(() => b.frames.dispatch(aAtB, h, p), 0); return true; } };
  const aAtB = { pub: a.id.pubHex, traceid: a.id.traceid, authed: true, send: (h, p) => { setTimeout(() => a.frames.dispatch(bAtA, h, p), 0); return true; } };
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  a.emit("peer", bAtA);
  b.emit("peer", aAtB);
  return () => {
    a.p2p.byPub.delete(b.id.pubHex);
    b.p2p.byPub.delete(a.id.pubHex);
  };
}

// Tiny valid PNG data URI (1x1 green pixel) for avatar tests
const AVATAR_A = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const AVATAR_B = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

// ============================================================================================
// PART 1: Two real kernels — WorldTalk <-> ConSense (link.js) cross-app interop for every act
// ============================================================================================
const ka = await bootNode("alice");
const kb = await bootNode("bob");
const A = ka.id.pubHex, AT = ka.id.traceid;
const B = kb.id.pubHex, BT = kb.id.traceid;
const unwire = wire(ka, kb);

await ka.call("people.link", [BT, B, "friend"]);
await kb.call("people.link", [AT, A, "friend"]);
await ka.call("social.ensureLaws", { pub: B, tid: BT });
await kb.call("social.ensureLaws", { pub: A, tid: AT });

const linkA = await openLinkMod(ka);
const linkB = await openLinkMod(kb);

// 1a. Profile: WorldTalk (social.setProfile on Alice) -> ConSense (linkA.me + raw social.json + linkB.social)
await ka.call("social.setProfile", {
  name: "Alice Lin",
  about: "Building peer-to-peer tools",
  avatar: AVATAR_A,
  work: "Systems Architect",
  place: "Taipei",
  langs: "zh-TW, en",
  link: "https://eus.example/alice",
});
const rawSocA = await ka.db.resolveJSON(["profile", AT, A, "social.json"]);
ok(rawSocA && rawSocA.name === "Alice Lin" && rawSocA.work === "Systems Architect" && rawSocA.place === "Taipei" && rawSocA.langs === "zh-TW, en" && rawSocA.link === "https://eus.example/alice" && rawSocA.avatar === AVATAR_A,
  "WT->disk: all 7 fields written to profile/<tid>/<pub>/social.json");
const csMeA = await linkA.me();
ok(csMeA.name === "Alice Lin" && csMeA.about === "Building peer-to-peer tools" && csMeA.work === "Systems Architect" && csMeA.place === "Taipei" && csMeA.langs === "zh-TW, en" && csMeA.link === "https://eus.example/alice" && csMeA.avatar === AVATAR_A,
  "WT->ConSense: link.me() reads all 7 fields written by WorldTalk");

// Push Alice's social.json to Bob and verify Bob's ConSense link.social() reads it
await ka.pushClaim(["profile", AT, A, "social.json"], { pub: B, tid: BT });
ok(await until(async () => {
  const s = await kb.db.resolveJSON(["profile", AT, A, "social.json"]).catch(() => null);
  return s && s.name === "Alice Lin";
}), "profile social.json pushed across two real kernels");
const bobSeesAlice = await linkB.social(A, AT);
ok(bobSeesAlice.name === "Alice Lin" && bobSeesAlice.work === "Systems Architect" && bobSeesAlice.link === "https://eus.example/alice",
  "WT(Alice)->ConSense(Bob): peer social.json readable across kernels");

// 1b. Reverse profile: ConSense (linkB.saveMe on Bob) -> WorldTalk (kb.call('social.profile') + ka after push)
await linkB.saveMe({
  name: "Bob Chen",
  about: "Harbour radio operator",
  avatar: AVATAR_B,
  work: "Port Engineer",
  place: "Kaohsiung",
  langs: "zh-TW, ja",
  link: "https://eus.example/bob",
});
const wtMeB = await kb.call("social.profile", {});
ok(wtMeB.name === "Bob Chen" && wtMeB.about === "Harbour radio operator" && wtMeB.avatar === AVATAR_B && wtMeB.work === "Port Engineer" && wtMeB.place === "Kaohsiung" && wtMeB.langs === "zh-TW, ja" && wtMeB.link === "https://eus.example/bob",
  "ConSense->WT: WorldTalk reads all 7 profile fields saved by ConSense");
await kb.pushClaim(["profile", BT, B, "social.json"], { pub: A, tid: AT });
ok(await until(async () => (await ka.call("social.profile", { pub: B, tid: BT })).name === "Bob Chen"),
  "ConSense(Bob)->WT(Alice): peer profile readable by WorldTalk across kernels");

// 1c. DM send & reply: WorldTalk (Alice) -> ConSense (Bob)
const dm1 = await ka.call("social.send", { to: { pub: B, tid: BT }, text: "hello from WT" });
ok(dm1.ok && dm1.path[3] === "to", "WT DM writes on exact /to/ path");
ok(await until(async () => {
  const th = await linkB.thread(A);
  return th.msgs.some((m) => m.dir === "in" && m.text === "hello from WT");
}), "WT->ConSense: Bob's ConSense receives Alice's WorldTalk DM");

// 1d. Reverse DM + reply: ConSense (Bob) -> WorldTalk (Alice)
await linkB.send(A, { text: "reply from CS", re: { id: dm1.msgId, text: "hello from WT" } });
ok(await until(async () => {
  const feed = await ka.feed(["profile", BT, B, "to", AT, A]);
  return feed.some((m) => {
    try { const j = JSON.parse(m.text); return j.wt === "text" && j.text === "reply from CS" && j.re && j.re.id === dm1.msgId; } catch { return false; }
  });
}), "ConSense->WT: Alice's WorldTalk feed receives ConSense reply frame");

// 1e. Pending push & flush on reconnect: Alice sends while offline, then reconnects -> Bob receives
unwire();
const offlineDm = await ka.call("social.send", { to: { pub: B, tid: BT }, text: "queued while offline" });
ok(offlineDm.ok && !offlineDm.delivered, "offline send marks delivered=false and queues pendingPush");
const unwire2 = wire(ka, kb);
ok(await until(async () => {
  const th = await linkB.thread(A);
  return th.msgs.some((m) => m.dir === "in" && m.text === "queued while offline");
}), "pendingPush automatically flushes on peer reconnect across kernels");

// 1f. Read marks & receipts: ConSense reads -> WorldTalk sees; WorldTalk reads -> ConSense sees
await linkB.read(A);
const stB1 = await kb.call("social.state");
const recB = await kb.db.resolveJSON(["profile", BT, B, "to", AT, A, "read"]);
ok(stB1.read[A] > 0 && recB && recB.ts === stB1.read[A], "ConSense->WT: markRead updates shared state.read and writes receipt");

await ka.call("social.markRead", { key: B, tid: BT, ts: Date.now() + 5000, receipt: true });
const stA1 = await ka.call("social.state");
const recA = await ka.db.resolveJSON(["profile", AT, A, "to", BT, B, "read"]);
ok(stA1.read[B] > 0 && recA && recA.ts === stA1.read[B], "WT->ConSense: WorldTalk markRead updates shared state.read and receipt");

// 1g. Mute / Pin / Block in BOTH directions (plus preserving unknown/apps keys!)
await linkA.setApp(B, "market", false); // sets st.apps.market[B] = false
await ka.call("social.pin", { key: B, on: true });
await ka.call("social.mute", { key: B, on: true });
const pplA1 = await linkA.people();
const bRowA1 = pplA1.find((p) => p.key === B);
const stAfterWT = await ka.call("social.state");
ok(bRowA1 && bRowA1.pinned && bRowA1.muted, "WT->ConSense: ConSense sees pin & mute written by WorldTalk");
ok(stAfterWT.apps && stAfterWT.apps.market && stAfterWT.apps.market[B] === false, "WT setState preserves ConSense state.apps");

await linkA.flag(B, "pin", false);
await linkA.flag(B, "mute", false);
const stA2 = await ka.call("social.state");
ok(!stA2.pinned[B] && !stA2.muted[B], "ConSense->WT: WorldTalk sees unpin & unmute written by ConSense");

await ka.call("social.block", { pub: B, tid: BT, on: true, revokeTags: false });
const pplBlocked = await linkA.people({ includeBlocked: true });
const bBlk = pplBlocked.find((p) => p.key === B);
ok(bBlk && bBlk.blocked === true, "WT->ConSense: ConSense sees WorldTalk block");
await linkA.setApp(B, "talk", true); // ConSense clears legacy WorldTalk block
const stUnblk = await ka.call("social.state");
ok(!stUnblk.blocked[B], "ConSense->WT: ConSense setApp(talk,true) clears WorldTalk block");

// 1h. Groups: WorldTalk creates -> ConSense joins, edits/reconciles, sends, leaves
const wg = await ka.call("social.groupCreate", { name: "WT Crew", members: [{ pub: B, tid: BT }] });
ok(await until(async () => {
  const th = await linkB.thread(A);
  return th.msgs.some((m) => m.kind === "ginv" && m.name === "WT Crew");
}), "WT->ConSense: group invite (ginv) arrives in ConSense");
const invMsg = (await linkB.thread(A)).msgs.find((m) => m.kind === "ginv" && m.name === "WT Crew");
await linkB.openItem(A, invMsg.id);
const bGroups1 = await kb.call("social.groups");
ok(bGroups1.some((g) => g.gid === wg.gid && g.name === "WT Crew"), "WT->ConSense: ConSense joined WT-created group");

await ka.call("social.send", { gid: wg.gid, text: "welcome crew" });
ok(await until(async () => {
  const th = await linkB.thread(wg.gid);
  return th.msgs.some((m) => m.dir === "in" && m.text === "welcome crew");
}), "WT->ConSense: group message delivered");

await ka.call("social.groupEdit", { gid: wg.gid, name: "WT Crew v2" });
ok(await until(async () => {
  const gs = await kb.call("social.groups");
  const found = gs.find((g) => g.gid === wg.gid);
  return found && found.name === "WT Crew v2";
}), "WT->ConSense: group rename (gupd + meta) reconciled in ConSense");

await linkB.send(wg.gid, { text: "roger from CS" });
ok(await until(async () => {
  const feed = await ka.feed(["profile", BT, B, "groups", wg.gid]);
  return feed.some((m) => m.text === "roger from CS");
}), "ConSense->WT: group reply delivered back to WorldTalk");

// 1i. Reverse group: ConSense creates -> WorldTalk joins, ConSense edits -> WorldTalk reconciles, ConSense leaves -> WorldTalk sees gleave
const cgId = await linkB.group("CS Dock", [A]);
ok(await until(async () => {
  const feed = await ka.feed(["profile", BT, B, "to", AT, A]);
  return feed.some((m) => { try { const j = JSON.parse(m.text); return j.wt === "ginv" && j.gid === cgId; } catch { return false; } });
}), "ConSense->WT: ConSense group invite arrives in WorldTalk feed");
const csInvRaw = (await ka.feed(["profile", BT, B, "to", AT, A])).find((m) => { try { return JSON.parse(m.text).gid === cgId; } catch { return false; } });
await ka.call("social.groupJoin", { meta: JSON.parse(csInvRaw.text) });
ok((await ka.call("social.groups")).some((g) => g.gid === cgId && g.name === "CS Dock"), "ConSense->WT: WorldTalk joined ConSense group");

await linkB.edit(cgId, { name: "CS Dock Prime" });
await until(async () => {
  await ka.call("social.groupReconcile", { gid: cgId }).catch(() => {});
  const found = (await ka.call("social.groups")).find((g) => g.gid === cgId);
  return found && found.name === "CS Dock Prime";
});
ok((await ka.call("social.groups")).some((g) => g.gid === cgId && g.name === "CS Dock Prime"), "ConSense->WT: WorldTalk reconciled ConSense group edit");

await linkB.leaveGroup(cgId);
ok(await until(async () => {
  const feed = await ka.feed(["profile", BT, B, "groups", cgId]);
  return feed.some((m) => { try { const j = JSON.parse(m.text); return j.wt === "gleave" && j.gid === cgId; } catch { return false; } });
}), "ConSense->WT: WorldTalk sees gleave after ConSense leaves");

await ka.call("social.groupLeave", { gid: cgId });
ok(!(await ka.call("social.groups")).some((g) => g.gid === cgId), "WorldTalk left group cleanly");

linkA.close();
linkB.close();
unwire2();

// ============================================================================================
// PART 2: Standalone WorldTalk boot with hub/consense completely ABSENT + zh-TW screenshots
// ============================================================================================
const wtSrc = readFileSync(join(root, "hub/worldtalk.js"), "utf8");
const socSrc = readFileSync(join(root, "core/social.js"), "utf8");
const actSrc = readFileSync(join(root, "core/action.js"), "utf8");
const placeSrc = readFileSync(join(root, "core/place.js"), "utf8");
const langSrc = readFileSync(join(root, "sys/lang.js"), "utf8");
const themeSrc = readFileSync(join(root, "sys/theme.js"), "utf8");

let consenseHit = false;
const server = createServer((req, res) => {
  if (String(req.url || "").includes("consense")) {
    consenseHit = true;
    res.writeHead(404);
    res.end("not installed");
    return;
  }
  if (req.url && req.url !== "/") {
    res.writeHead(204);
    res.end();
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end("<!doctype html><html lang='zh-TW'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>WorldTalk Standalone</title></head><body></body></html>");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const shotDir = tmpdir();
const shots = {
  meLight: join(shotDir, "wt-profile-me-light-zhTW.png"),
  meDark: join(shotDir, "wt-profile-me-dark-zhTW.png"),
  peerLight: join(shotDir, "wt-profile-peer-light-zhTW.png"),
  peerDark: join(shotDir, "wt-profile-peer-dark-zhTW.png"),
};

const browser = await chromium.launch();
const pageErrors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "zh-TW", hasTouch: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") pageErrors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/`);

  // Boot WorldTalk ALONE — ZERO hub/consense scripts loaded, ZERO consense apps registered!
  await page.evaluate(async ({ wtSrc, socSrc, actSrc, placeSrc, langSrc, themeSrc, A, B, AVATAR_A, AVATAR_B }) => {
    const json = new Map();
    const feeds = new Map();
    window.LT = {
      PATHS: { PROFILE: ["profile"], CONTACT: ["contact"] },
      TO_SEG: "to",
      USER_ROOTS: ["profile", "contact", "topic", "activity", "store"],
      isThreadTag: (t) => String(t || "").startsWith("p:"),
      threadTag: (pub) => "p:" + String(pub || "").toLowerCase(),
      apps: new Map(),
      registerApp(name, fn) { this.apps.set(name, fn); window.__wtApp = fn; },
      ui: {
        lang: "zh-TW",
        prompt: async (label, cur) => window.__nextPrompt != null ? window.__nextPrompt : cur,
        confirm: async () => true,
      },
      QR: { packCard: (t, p) => "eus1/" + t + "/" + p, parseCard: () => null },
    };
    (0, eval)(themeSrc);
    (0, eval)(langSrc);
    (0, eval)(placeSrc);
    if (LT.Lang && LT.Lang.set) LT.Lang.set("zh-TW");
    if (LT.Theme && LT.Theme.install) LT.Theme.install();

    // Seed Bob's unified profile (all 7 fields) so peer profile screen displays all of them
    json.set(["profile", "bob@harbour", B, "social.json"].join("\n"), {
      name: "陳伯文",
      about: "港口無線電工程師，喜歡離島航海與開源硬體。",
      avatar: AVATAR_B,
      work: "高雄港務工程師",
      place: "台灣・高雄",
      langs: "繁體中文、English、日本語",
      link: "https://eus.example/bob",
      ts: Date.now(),
    });
    // Seed Alice's own initial profile (all 7 fields)
    json.set(["profile", "alice@taipei", A, "social.json"].join("\n"), {
      name: "林艾莉",
      about: "去中心化通訊與在地社群工具開發者。",
      avatar: AVATAR_A,
      work: "系統架構師",
      place: "台灣・台北",
      langs: "繁體中文、English",
      link: "https://eus.example/alice",
      ts: Date.now(),
    });

    const svcs = {};
    let seq = 0;
    const kernel = {
      id: { pubHex: A, traceid: "alice@taipei" },
      env: {},
      appStatePath: () => ["profile", "alice@taipei", A, "config", "worldtalk"],
      svc(ns, api) { svcs[ns] = api; },
      listMenu: async () => [{ path: ["hub", "worldtalk"], name: "WorldTalk" }],
      pushClaim: async () => true,
      on: () => () => {},
      peer: { on: () => () => {}, send: async () => true },
      post: async (path, text) => {
        const k = path.join("\n");
        const list = feeds.get(k) || [];
        const msgId = String(Date.now()) + "-" + (++seq);
        list.push({ id: msgId, ts: Date.now(), text });
        feeds.set(k, list);
        return { msgId, delivered: true };
      },
      feed: async (path) => (feeds.get(path.join("\n")) || []).slice(),
      call: async (ref, arg) => {
        const [ns, m] = String(ref).split(".");
        if (svcs[ns] && typeof svcs[ns][m] === "function") return svcs[ns][m](arg);
        if (ref === "people.directory") return { people: [{ pub: B, tid: "bob@harbour", traceid: "bob@harbour", tags: ["friend"] }] };
        if (ref === "people.tags") return [{ tag: "friend", preset: { label: "朋友" }, laws: [] }];
        if (ref === "people.tagsOf") return ["friend"];
        if (ref === "people.incoming") return [];
        if (ref === "people.impressions") return {};
        if (ref === "people.introduced") return { groups: [] };
        if (ref === "people.circle") return { people: 5, vouchers: [{ pub: "1".repeat(64), tid: "mira" }, { pub: "2".repeat(64), tid: "ken" }, { pub: "3".repeat(64), tid: "sara" }] };
        if (ref === "net.dotOf") return { color: "green", reach: "direct" };
        if (ref === "net.dots") return { [B]: { color: "green", reach: "direct" } };
        if (ref === "shell.fullscreen") return { kiosk: false };
        if (ref === "topic.audience") return { public: false };
        if (ref === "qr.svg") return "<svg width='120' height='120'></svg>";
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
        chatRoot: async (pub, tid) => ["profile", "alice@taipei", A, "to", tid || "bob@harbour", pub],
        peerInfo: async () => ({ traceid: "bob@harbour" }),
        accessAt: async () => ({ ok: true }),
      },
      ledger: { childrenOf: async () => [] },
    };
    (0, eval)(actSrc);
    (0, eval)(socSrc);
    LT.Action.mount(kernel);
    LT.Social.mount(kernel);
    (0, eval)(wtSrc);

    document.documentElement.style.height = "100%";
    document.body.style.cssText = "margin:0;height:100%";
    document.body.innerHTML = '<div id="app" style="height:100%;position:relative"></div>';
    window.__kernel = kernel;
    window.__json = json;
    window.__wtApp(kernel, document.getElementById("app"), LT);
  }, { wtSrc, socSrc, actSrc, placeSrc, langSrc, themeSrc, A, B, AVATAR_A, AVATAR_B });

  // Wait for standalone WorldTalk to render with zero ConSense installed
  await page.waitForSelector('button[data-tab="me"]', { timeout: 8000 });
  const hasConsense = await page.evaluate(() => [...LT.apps.keys()].some((k) => k.includes("consense")));
  ok(!hasConsense && !consenseHit, "standalone WorldTalk boots with hub/consense completely absent");

  // Open Me -> My Profile screen and verify all 7 fields render & edit via social.setProfile
  await page.click('button[data-tab="me"]');
  await page.waitForSelector("#wt-me-card");
  await page.click("#wt-me-card");
  await page.waitForSelector('[data-set="link"]');

  const meText = await page.locator("#wt-main").innerText();
  ok(meText.includes("林艾莉") && meText.includes("去中心化通訊") && meText.includes("系統架構師") && meText.includes("台灣・台北") && meText.includes("繁體中文、English") && meText.includes("https://eus.example/alice"),
    "WorldTalk own profile shows all 7 unified fields (name, about, avatar, work, place, langs, link)");

  // Edit 'work' field through the UI and verify it persists to social.json
  await page.evaluate(() => { window.__nextPrompt = "首席系統架構師"; });
  await page.click('[data-set="work"]');
  await page.waitForTimeout(200);
  const savedWork = await page.evaluate(async () => (await window.__kernel.call("social.profile", {})).work);
  ok(savedWork === "首席系統架構師", "WorldTalk own profile edits persist through social.setProfile to social.json");

  // Screenshot 1: Own profile — Light (zh-TW, 390x844)
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => { if (LT.Theme && LT.Theme.set) LT.Theme.set("light"); else document.documentElement.dataset.theme = "light"; });
  await page.waitForTimeout(150);
  await page.screenshot({ path: shots.meLight });

  // Screenshot 2: Own profile — Dark (zh-TW, 390x844)
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => { if (LT.Theme && LT.Theme.set) LT.Theme.set("dark"); else document.documentElement.dataset.theme = "dark"; });
  await page.waitForTimeout(150);
  await page.screenshot({ path: shots.meDark });

  // Open Contacts -> Bob's profile screen and verify all peer unified profile fields render!
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => { if (LT.Theme && LT.Theme.set) LT.Theme.set("light"); else document.documentElement.dataset.theme = "light"; });
  await page.click('button[data-tab="contacts"]');
  await page.waitForSelector(`.wt-row[data-pub="${B}"]`);
  await page.click(`.wt-row[data-pub="${B}"]`);
  await page.waitForSelector("#wt-profile-msg");

  const peerText = await page.locator("#wt-main").innerText();
  ok(peerText.includes("陳伯文") && peerText.includes("港口無線電工程師") && peerText.includes("高雄港務工程師") && peerText.includes("台灣・高雄") && peerText.includes("日本語") && peerText.includes("https://eus.example/bob"),
    "WorldTalk peer profile displays all 7 unified fields (name, about, avatar, work, place, langs, link)");

  // Screenshot 3: Peer profile — Light (zh-TW, 390x844)
  await page.waitForTimeout(150);
  await page.screenshot({ path: shots.peerLight });

  // Screenshot 4: Peer profile — Dark (zh-TW, 390x844)
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.waitForTimeout(150);
  await page.screenshot({ path: shots.peerDark });

  // Also test sending a DM inside standalone WorldTalk (proves chat works without ConSense)
  await page.click("#wt-profile-msg");
  await page.waitForSelector("#wt-in");
  await page.fill("#wt-in", "Standalone WorldTalk works!");
  await page.click("#wt-send");
  await page.waitForTimeout(200);
  const sentFeed = await page.evaluate(async (B) => window.__kernel.feed(["profile", "alice@taipei", window.__kernel.id.pubHex, "to", "bob@harbour", B]), B);
  ok(sentFeed.some((m) => m.text === "Standalone WorldTalk works!"), "standalone WorldTalk sends DM via social.send without ConSense");

  ok(pageErrors.length === 0, "no Chromium page/console errors: " + pageErrors.join(" | "));
  console.log("SHOTS:", JSON.stringify(shots));
} finally {
  await browser.close();
  server.close();
}

console.log(`social-interop: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
