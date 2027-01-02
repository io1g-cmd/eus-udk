// node test/flows/flow-map.mjs
// End-to-end real-browser, multi-process, real-P2P verification of /hub/map (map@1.1):
//   1. Standalone /hub/map on 390x844 phone AND 1280x800 desktop (screenshots visually verified)
//   2. Real P2P name convergence in BOTH orders + offline edit & rejoin (Alice <-> Bob)
//   3. Stranger flood over real P2P shows nothing
//   4. Delivery fixture app (kernel.use('map') + kernel.view('map')) — zero knowledge of any game
//   5. 3D shared-module fixture app (kernel.module('map', { v: 1 })) drawing its own 3D mesh into globe.scene
import { readFileSync } from "fs";
import { join } from "path";
import { startRig, EUS_ROOT } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-map", { count: 3, basePort: 18210, sigPort: 13901, gpu: true });
const [A, B, S] = rig.nodes; // Alice, Bob, Stranger

try {
  await rig.signIn(A, { q1: "map alpha pine",   q2: "blue bay",  q3: "gold key",  tid: "alice-map" });
  await rig.signIn(B, { q1: "map beta cedar",   q2: "red pier",  q3: "iron key",  tid: "bob-map" });
  await rig.signIn(S, { q1: "map stranger ash", q2: "dark lane", q3: "grey key",  tid: "stranger-map" });

  // Meet Alice <-> Bob via ConSense Meet (real P2P); Stranger is NEVER added by Alice or Bob!
  await rig.openFromStart(A.page, /ConSense|共識/i);
  await rig.openFromStart(B.page, /ConSense|共識/i);
  const fA = await rig.waitAppFrame(A.page, ".cs-nav");
  const fB = await rig.waitAppFrame(B.page, ".cs-nav");
  ok(!!(await rig.meetMutual(A, B, fA, fB)), "Alice & Bob met over real P2P");

  // Enable live sync on /hub/map/names for friends on both Alice and Bob
  for (const N of [A, B]) {
    await N.page.evaluate(async () => {
      await window.kernel.call("people.setLaw", [["hub", "map", "names"], "friend", { row: "L", mode: "E", freq: 5 }]);
      await window.kernel.call("people.setLaw", [["hub", "map", "names"], "friend", { row: "D", mode: "E", freq: 5 }]);
      // Allow map suggest OS confirm in headless browser test (still goes through confirm hook!)
      window.kernel._mapConfirmSuggest = async () => true;
      if (window.LT.ui) window.LT.ui.confirm = async () => true;
    });
  }

  // ---- 1. Standalone /hub/map on Desktop (1280x800): open from Start, search, tap, add a name! ----
  await rig.openFromStart(A.page, /^Map$|地圖|地图/i);
  const mA = await rig.waitAppFrame(A.page, ".mp-gl canvas", 25000);
  await A.page.waitForTimeout(1500);
  ok(!!mA, "Standalone /hub/map opened from Start on desktop (1280x800)");
  await rig.shot(A.page, "01-map-desktop-globe");

  // Search "Tokyo" in the real search box and fly there!
  const qBox = mA.locator("[data-q]");
  await qBox.fill("Tokyo");
  await A.page.waitForTimeout(400);
  const firstHit = mA.locator("[data-pop] [data-hi]").first();
  await firstHit.waitFor({ state: "visible", timeout: 8000 });
  await rig.press(firstHit);
  await A.page.waitForTimeout(1000);
  await rig.shot(A.page, "02-map-desktop-tokyo-sheet");

  // Add a signed community name in 1 line through the real bottom sheet!
  const sheetForm = mA.locator("[data-suggest-form]");
  await sheetForm.waitFor({ state: "visible", timeout: 8000 });
  await sheetForm.locator("input[name=nm]").fill("Harbor Lantern");
  await rig.press(sheetForm.locator("button[type=submit]"));
  await rig.clearMasks(A.page, mA, "suggest-name");
  const savedTxt = await rig.waitUntil(async () => {
    const tx = await mA.locator("[data-sheet]").innerText().catch(() => "");
    return /(Signed by|簽署者|签署者)\s*1 \/ 1/i.test(tx) ? "signed by 1" : null;
  }, 10000, 250);
  ok(!!savedTxt, `Alice added signed name 'Harbor Lantern' in 1 line on real screen (${savedTxt})`);
  await rig.shot(A.page, "03-map-desktop-name-signed");

  // ---- 2. Standalone /hub/map on Phone viewport (390x844)! ----
  await A.page.setViewportSize({ width: 390, height: 844 });
  await A.page.waitForTimeout(800);
  const phoneFits = await mA.evaluate(() => {
    const r = document.querySelector(".mp").getBoundingClientRect();
    const s = document.querySelector("[data-q]").getBoundingClientRect();
    return r.width <= 391 && s.right <= 391 && s.height >= 40;
  });
  ok(phoneFits, "Standalone /hub/map fits cleanly on 390x844 phone with >= 40px tap targets");
  await rig.shot(A.page, "04-map-phone-390x844");
  await A.page.setViewportSize({ width: 1280, height: 800 });
  await A.page.waitForTimeout(400);

  // ---- 3. Real P2P name convergence (both orders) + offline edit & rejoin + stranger flood! ----
  await rig.openFromStart(B.page, /^Map$|地圖|地图/i);
  const mB = await rig.waitAppFrame(B.page, ".mp-gl canvas", 25000);
  await B.page.waitForTimeout(1000);

  // Bob receives Alice's signed "Harbor Lantern" over real P2P!
  const bobSawAlice = await rig.waitUntil(async () => {
    const hits = await mB.evaluate(() => window.__eusMap && window.__eusMap.service.geocode("Harbor Lantern"));
    return Array.isArray(hits) && hits.length >= 1;
  }, 20000, 350);
  ok(!!bobSawAlice, "Bob received Alice's signed name 'Harbor Lantern' over real P2P");

  // Order 2 + Offline edit & rejoin: Bob goes offline, BOTH Alice and Bob add different names, Bob rejoins!
  await B.page.evaluate(() => {
    window.__savedSig = window.kernel.config.signalUrl;
    for (const p of [...window.kernel.p2p.peers.values()]) window.kernel.p2p._drop(p);
    window.kernel.p2p.signal.close();
  });
  await A.page.waitForTimeout(400);
  const resOffA = await mA.evaluate(async () => {
    if (window.LT && window.LT.ui) window.LT.ui.confirm = async () => true;
    return window.__eusMap.service.suggest({
      id: "east-pier", kind: "landmark", at: { lng: 139.75, lat: 35.65 }, name: { en: "East Pier", "zh-tw": "東碼頭" }, rank: 2, layer: "today",
    });
  });
  await B.page.evaluate(() => window.LT.Gate.setPolicy(window.kernel, ["hub", "map"], { write: "allow", net: "allow" }));
  const resOffB = await mB.evaluate(async () => {
    if (window.LT && window.LT.ui) window.LT.ui.confirm = async () => true;
    return window.__eusMap.service.suggest({
      id: "south-dock", kind: "landmark", at: { lng: 139.72, lat: 35.62 }, name: { en: "South Dock", "zh-tw": "南船塢" }, rank: 2, layer: "today",
    });
  });
  ok(!!(resOffA && resOffA.ok && resOffB && resOffB.ok), "Both Alice & Bob wrote signed names while Bob was offline");

  // Stranger floods 30 fake names and dials Alice while Bob is rejoining!
  await S.page.evaluate(async ({ ap, at }) => {
    await window.kernel.reach(ap, at, 6000).catch(() => null);
    for (let i = 0; i < 30; i++) {
      await window.kernel.db.writeJSON(["hub", "map", "names", "r2_31_12", "stranger-spam-" + i], {
        v: 1, kind: "city", at: { lng: 139.7, lat: 35.68 }, name: { en: "FLOOD SPAM " + i }, rank: 0, layer: "today",
      });
    }
  }, { ap: A.pub, at: A.tid });

  // Bob rejoins online!
  await B.page.evaluate(async ({ ap, at }) => {
    await window.kernel.setConfig({ signalUrl: window.__savedSig, signals: [window.__savedSig] });
    const end = Date.now() + 10000;
    while (Date.now() < end && !window.kernel.p2p._loggedIn) await new Promise((r) => setTimeout(r, 100));
    await window.kernel.reach(ap, at, 10000).catch(() => null);
    await window.kernel.call("net.refresh").catch(() => null);
  }, { ap: A.pub, at: A.tid });
  await A.page.evaluate(() => window.kernel.call("net.refresh").catch(() => null));

  const bothConverged = await rig.waitUntil(async () => {
    await mA.evaluate(() => window.__eusMap && window.__eusMap.namesStore.syncRoot());
    await mB.evaluate(() => window.__eusMap && window.__eusMap.namesStore.syncRoot());
    const [aHas, bHas, aSpam] = await Promise.all([
      mA.evaluate(() => !!(window.__eusMap && window.__eusMap.service.geocode("South Dock").length && window.__eusMap.service.geocode("East Pier").length)),
      mB.evaluate(() => !!(window.__eusMap && window.__eusMap.service.geocode("South Dock").length && window.__eusMap.service.geocode("East Pier").length)),
      mA.evaluate(() => (window.__eusMap ? window.__eusMap.service.geocode("FLOOD SPAM").length : -1)),
    ]);
    return aHas && bHas && aSpam === 0;
  }, 25000, 600);
  ok(!!bothConverged, "After offline edit & rejoin: Alice & Bob converged on East Pier + South Dock, and 0 stranger flood items appeared");

  // ---- 4. Delivery fixture app (kernel.use('map') + kernel.view('map')) ----
  const deliverySrc = readFileSync(join(EUS_ROOT, "test", "fixtures", "delivery-app.js"), "utf8");
  await A.page.evaluate(async (src) => {
    await window.kernel.db.write(["hub", "delivery-demo"], window.LT.U.utf8(src), { kind: "app", name: "Delivery Demo", mime: "text/javascript" });
    await window.kernel.install({ name: "Delivery Demo", path: ["hub", "delivery-demo"] });
  }, deliverySrc);
  await rig.openFromStart(A.page, /Delivery Demo/i);
  const delOk = await rig.waitUntil(async () => {
    for (const f of A.page.frames()) {
      try { const r = await f.evaluate(() => window.__deliveryFixture || null); if (r && r.ok) return r; } catch {}
    }
    return null;
  }, 25000, 350);
  ok(!!(delOk && delOk.ok && delOk.provider === "/hub/map" && delOk.km > 350 && delOk.km < 450),
    `Delivery fixture app geocoded & rendered route via kernel.view('map') (${JSON.stringify(delOk)})`);
  await A.page.waitForTimeout(700);
  await rig.shot(A.page, "05-fixture-delivery-app");

  // ---- 5. 3D shared-module fixture app (kernel.module('map', { v: 1 }) drawing into shared globe) ----
  const globe3dSrc = readFileSync(join(EUS_ROOT, "test", "fixtures", "globe-3d-app.js"), "utf8");
  await A.page.evaluate(async (src) => {
    await window.kernel.db.write(["hub", "globe3d-demo"], window.LT.U.utf8(src), { kind: "app", name: "Globe 3D Demo", mime: "text/javascript" });
    await window.kernel.install({ name: "Globe 3D Demo", path: ["hub", "globe3d-demo"] });
  }, globe3dSrc);
  await rig.openFromStart(A.page, /Globe 3D Demo/i);
  const g3dOk = await rig.waitUntil(async () => {
    for (const f of A.page.frames()) {
      try { const r = await f.evaluate(() => window.__globe3dFixture || null); if (r && r.ok) return r; } catch {}
    }
    return null;
  }, 25000, 350);
  ok(!!(g3dOk && g3dOk.ok && g3dOk.meshName === "custom-3d-beacon"),
    `3D fixture app loaded kernel.module('map') and drew custom 3D mesh into shared globe (${JSON.stringify(g3dOk)})`);
  await A.page.waitForTimeout(700);
  await rig.shot(A.page, "06-fixture-globe-3d-module");

  const summit = await rig.waitUntil(() => rig.nodes[0].page.frames().reduce(async (p, f) => (await p) || f.evaluate(() => window.__eusMap && window.__eusMap.globe.elevationAt(86.925, 27.988) > 5000).catch(() => false), Promise.resolve(false)), 15000, 300);
  ok(!!summit, "the map alone, with no game beside it, has the real terrain (the Himalaya is high)");
  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
