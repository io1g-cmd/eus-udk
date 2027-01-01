// node test/flows/flow-6-hub.mjs
// Flow 6: Hub — get a program from the other person, a newer version appears,
//         a table about a version, switch.
import { startRig } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-6-hub", { count: 2, basePort: 18160, sigPort: 13896 });
const [A, B] = rig.nodes;

try {
  await rig.signIn(A, { q1: "hub north", q2: "code book", q3: "blue pen", tid: "alice-f6" });
  await rig.signIn(B, { q1: "hub south", q2: "tool shed", q3: "red pen", tid: "bob-f6" });
  await rig.openFromStart(A.page, /ConSense|共識/i);
  await rig.openFromStart(B.page, /ConSense|共識/i);
  const fA = await rig.waitAppFrame(A.page, ".cs-nav");
  const fB = await rig.waitAppFrame(B.page, ".cs-nav");
  ok(!!(await rig.meetMutual(A, B, fA, fB)), "Alice & Bob met over real P2P");

  // Bob publishes v1.0.0 of a small program under ["hub", "chess-f6"]!
  const appPath = ["hub", "chess-f6"];
  for (const N of [A, B]) {
    await N.page.evaluate(async () => {
      await window.kernel.call("people.setLaw", [["hub"], "friend", { row: "L", mode: "E", freq: 60 }]);
      await window.kernel.call("people.setLaw", [["hub"], "friend", { row: "D", mode: "E", freq: 60 }]);
    });
  }
  await B.page.evaluate(async (p) => {
    await window.kernel.call("pkg.publish", {
      path: p, name: "Chess F6", version: "1.0.0", shelf: ["Games"],
      description: "Simple chess table",
      source: "registerApp('chess-f6', (container) => { container.innerHTML = '<h1>Chess F6 v1.0.0</h1>'; });",
    });
  }, appPath);

  // 1) Alice opens Hub from Start -> Browse -> finds Bob's program -> presses Get to install v1.0.0!
  await rig.openFromStart(A.page, /^Hub$|中心|程式/i);
  const hubA = await rig.waitAppFrame(A.page, "#hb-tabs", 20000);
  await A.page.waitForTimeout(800);
  await rig.shot(A.page, "01-hub-browse");

  const searchBox = hubA.locator("#hb-q");
  const foundV1 = await rig.waitUntil(async () => {
    await searchBox.fill("chess-f6");
    await A.page.waitForTimeout(400);
    return hubA.locator(".hb-tile, .hb-item, button").filter({ hasText: /Chess F6|chess-f6/i }).first().isVisible().catch(() => false);
  }, 20000, 800);
  ok(!!foundV1, "Alice discovers Bob's Chess F6 v1.0.0 in Hub Browse via real P2P");
  await rig.shot(A.page, "02-hub-found-v1");
  // Record UX snag if Hub Browse showed slug instead of name!
  const tileTxt = await hubA.locator(".hb-tile, .hb-item").filter({ hasText: /Chess F6|chess-f6/i }).first().innerText().catch(() => "");
  if (/chess-f6/i.test(tileTxt) && !/Chess F6/.test(tileTxt)) {
    rig.snags.push("Hub Browse shows path slug ('chess-f6' / 'No description') for a 1-friend program because hub/hub.js readItem calls db.meta(path) without {requireOwnIfSolo:false}");
  }

  const getBtn = hubA.locator(".hb-tile, .hb-item").filter({ hasText: /Chess F6|chess-f6/i }).first().locator(".hb-get, button").filter({ hasText: /Get|Install|取得|安裝/i }).first();
  await rig.press(getBtn);
  await rig.clearMasks(A.page, hubA, "install-v1");
  const installedV1 = await rig.waitUntil(async () => {
    const st = await A.page.evaluate((p) => window.kernel.call("pkg.status", { path: p }), appPath);
    return st && st.items && st.items[0] && st.items[0].installed && st.items[0].runs && st.items[0].runs.version === "1.0.0";
  }, 20000, 300);
  ok(!!installedV1, "Alice installed Chess F6 v1.0.0 from Bob via real Hub UI");
  await rig.shot(A.page, "03-hub-installed-v1");

  // 2) Bob publishes v2.0.0 with release notes -> Alice checks Hub 'Mine' tab and sees `v1.0.0 → v2.0.0`!
  const pub2 = await B.page.evaluate(async (p) => {
    return window.kernel.call("pkg.publish", {
      path: p, name: "Chess F6", version: "2.0.0", shelf: ["Games"],
      description: "Simple chess table", notes: "Added pawn promotion",
      source: "registerApp('chess-f6', (container) => { container.innerHTML = '<h1>Chess F6 v2.0.0</h1>'; });",
    });
  }, appPath);

  await searchBox.fill("");
  await rig.press(hubA.locator("#hb-tabs button[data-tab=installed]"));
  const sawV2 = await rig.waitUntil(async () => {
    const row = hubA.locator(".hb-up").filter({ hasText: /Chess F6|chess-f6/i }).first();
    const t = await row.innerText().catch(() => "");
    if (/2\.0\.0/.test(t)) return true;
    await A.page.evaluate((p) => window.kernel.call("pkg.status", { path: p }).catch(() => null), appPath);
    await hubA.locator("#hb-tabs button[data-tab=installed]").click().catch(() => {});
    return false;
  }, 25000, 1000);
  ok(!!sawV2, "Newer version v2.0.0 appears on Alice's Hub 'Mine' screen (v1.0.0 -> v2.0.0)");
  await rig.shot(A.page, "04-hub-mine-sees-v2");

  // 3) Open a Round Table about v2.0.0 (via about.propose) and inspect it in Hub Details ('What people say')!
  const prop = await A.page.evaluate(async ({ p, h }) => {
    return window.kernel.call("about.propose", { path: p, hash: h, text: "Should we switch Chess F6 to v2.0.0?" });
  }, { p: appPath, h: pub2.hash });
  ok(!!(prop && (prop.path || prop.roundPath || prop.ok)), "Opened a Round Table about Chess F6 v2.0.0");

  // Open ⋯ -> Details on Chess F6 in Hub to see the version & table on screen!
  const upRow = hubA.locator(".hb-up").filter({ hasText: /Chess F6|chess-f6/i }).first();
  await rig.press(upRow.locator("[data-upmore]"));
  await A.page.waitForTimeout(300);
  const detItem = hubA.locator(".hb-ctx button").filter({ hasText: /Details|詳情|详情/i }).first();
  await detItem.waitFor({ state: "visible", timeout: 8000 });
  await rig.press(detItem);
  await A.page.waitForTimeout(900);
  await rig.shot(A.page, "05-hub-details-version-table");
  // Close Details sheet
  await rig.press(hubA.locator(".hb-sheet [data-x]").first());
  await A.page.waitForTimeout(400);

  // 4) Switch to v2.0.0 by pressing the real `Get it now` / `Switch` button on Hub 'Mine'!
  const swBtn = hubA.locator(".hb-up").filter({ hasText: /Chess F6|chess-f6/i }).first().locator("[data-upgo]");
  await swBtn.waitFor({ state: "visible", timeout: 8000 });
  const btnLabel1 = (await swBtn.innerText().catch(() => "")).trim();
  await rig.press(swBtn);
  await rig.clearMasks(A.page, hubA, "switch-v2");
  // If first click was "Get it now" (download), wait for "Switch" button and press it too!
  const switchedV2 = await rig.waitUntil(async () => {
    const st = await A.page.evaluate((p) => window.kernel.call("pkg.status", { path: p }), appPath);
    if (st && st.items && st.items[0] && st.items[0].runs && st.items[0].runs.version === "2.0.0") return true;
    const b = hubA.locator(".hb-up").filter({ hasText: /Chess F6|chess-f6/i }).first().locator("[data-upgo]");
    const lbl = (await b.innerText().catch(() => "")).trim();
    if (/Switch|換新版|换新版/i.test(lbl) && await b.isEnabled().catch(() => false)) {
      await rig.press(b);
      await rig.clearMasks(A.page, hubA, "switch-v2-2");
    }
    return false;
  }, 25000, 600);
  ok(!!switchedV2, `Alice switched Chess F6 to v2.0.0 through real Hub UI (initial button="${btnLabel1}")`);
  await rig.shot(A.page, "06-hub-switched-to-v2");

  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
