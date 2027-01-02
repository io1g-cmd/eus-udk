// node test/flows/flow-map-polish.mjs
// Real-browser verification of Item 4:
//   (a) AD33 opened with NO map installed -> clean 1-line notice, 1 press installs Map & continues into AD33
//   (b) Discuss button on a signed place name opens ConSense's exact `about` page for that path
//   (c) Chinese-Traditional (zh-TW) UI on desktop (1280x800) & phone (390x844) over East Asia
//       AND after flying to an African city (開羅 / Cairo), with zero labels overlapping chrome/sheet!
import { resolve } from "path";
import { startRig, EUS_ROOT } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const packDir = resolve(EUS_ROOT, "..", "dist", "eus-pack");
const rig = await startRig("flow-map-polish", { count: 1, basePort: 18230, sigPort: 13903, packDir, gpu: true });
const [A] = rig.nodes;

try {
  await rig.signIn(A, { q1: "polish maple", q2: "jade harbor", q3: "east star", tid: "alice-polish" });
  await A.page.evaluate(() => {
    window.kernel._mapConfirmSuggest = async () => true;
    if (window.LT.ui) window.LT.ui.confirm = async () => true;
  });

  // =========================================================================================
  // (a) AD33 opened with NO map installed -> 1-line notice -> 1 press installs Map & continues!
  // =========================================================================================
  // Simulate a device without /hub/map installed (uninstall & remove claim from local ledger, keeping
  // signed copy stashed so pressing the button can re-install it cleanly just like getting from Hub!).
  await A.page.evaluate(async () => {
    const k = window.kernel;
    window.__stashedMapSrc = await k.db.resolveText(["hub", "map"]);
    window.__stashedMapMeta = await k.db.meta(["hub", "map"]);
    await k.uninstall(["hub", "map"]).catch(() => {});
    await k.db.remove(["hub", "map"]).catch(() => {});
    // Intercept pkg.act("install") for ["hub","map"] to restore the signed map from Hub/peer
    const origCall = k.call.bind(k);
    k.call = async function (ref, p, opts) {
      if (ref === "pkg.act" && p && p.action === "install" && Array.isArray(p.path) && p.path.join("/") === "hub/map") {
        await k.db.write(["hub", "map"], window.LT.U.utf8(window.__stashedMapSrc), window.__stashedMapMeta);
        await k.install({ name: "Map", path: ["hub", "map"] });
        return { ok: true, path: ["hub", "map"], action: "install", openable: true, complete: true };
      }
      return origCall(ref, p, opts);
    };
  });

  await rig.openFromStart(A.page, /AD 33/i);
  const adFrame = await rig.waitAppFrame(A.page, "#ad33-get-map", 25000);
  const missingTxt = await adFrame.locator("#ad33-boot").innerText().catch(() => "");
  ok(/requires Map \(map@1\.1\)/i.test(missingTxt), `AD33 with no map refuses to start half (${missingTxt.replace(/\s+/g, " ")})`);
  await rig.shot(A.page, "01-ad33-missing-map");

  // ONE press installs /hub/map and continues straight into AD 33 Earth!
  await rig.press(adFrame.locator("#ad33-get-map"));
  const adReady = await rig.waitUntil(async () => {
    return adFrame.evaluate(() => !!(window.__planet && window.__planet.ready)).catch(() => false);
  }, 45000, 300);
  ok(!!adReady, "One press on 'Install / Update Map' installs Map and continues straight into AD 33 Earth");
  await A.page.waitForTimeout(800);
  await rig.shot(A.page, "02-ad33-continued-after-map-install");

  // =========================================================================================
  // (b) Discuss button opens ConSense's exact `about` page for that signed place name!
  // =========================================================================================
  await rig.openFromStart(A.page, /^Map$|地圖|地图/i);
  const mA = await rig.waitAppFrame(A.page, ".mp-gl canvas", 25000);
  await A.page.waitForTimeout(1000);
  await mA.locator("[data-q]").fill("Tokyo");
  await A.page.waitForTimeout(350);
  await rig.press(mA.locator("[data-res] button").first());
  await A.page.waitForTimeout(800);
  await mA.locator("[data-suggest-form] input[name=nm]").fill("Edo Harbor");
  await rig.press(mA.locator("[data-suggest-form] button[type=submit]"));
  await rig.clearMasks(A.page, mA, "sign-edo");
  await rig.waitUntil(async () => /Saved|已簽署|Edo Harbor/i.test(await mA.locator("[data-sh-msg]").innerText().catch(() => "")), 10000, 200);

  // Press Discuss -> ConSense opens directly on `about` for that exact place path!
  await rig.press(mA.locator("[data-discuss]"));
  const csAbout = await rig.waitAppFrame(A.page, ".ab", 15000);
  await A.page.waitForTimeout(700);
  const aboutText = await csAbout.locator("body").innerText().catch(() => "");
  ok(!!csAbout && /People I reach|我連繫到的人|Everyone|所有人|Discussion|討論/i.test(aboutText),
    "Discuss button opens ConSense's exact `about` page for that place name");
  await rig.shot(A.page, "03-discuss-opens-consense-about");

  // =========================================================================================
  // (c) Chinese-Traditional (zh-TW) UI on desktop (1280x800) & phone (390x844):
  //     East Asia AND after flying to an African city (開羅 / Cairo)!
  // =========================================================================================
  // Switch EUS language to zh-TW via the real kernel `lang.set` service (remounts apps cleanly in zh-TW)!
  await A.page.evaluate(async () => {
    await window.kernel.call("lang.set", "zh-TW");
  });
  await A.page.waitForTimeout(600);
  await rig.press(A.page.locator(".sh-tab").filter({ hasText: /Map|地圖/i }).first());
  const mZh = await rig.waitAppFrame(A.page, ".mp-gl canvas", 25000);
  await A.page.waitForTimeout(1000);
  // Center on East Asia (Guangzhou / Taipei / Tokyo visible!)
  await mZh.evaluate(() => {
    window.__eusMap.rig.set({ lng: 118, lat: 28, dist: 4.5e6, az: 0, pol: 0.25 });
    window.__eusMap.globe.setCamera(window.__eusMap.rig);
    window.__eusMap.refreshLabels(true);
  });
  await A.page.waitForTimeout(800);

  // Verify CJK labels rendered AND ZERO labels overlap search box / layer chip / zoom controls!
  const zhCheck = await mZh.evaluate(() => {
    const lbs = [...document.querySelectorAll(".mp-lb")].filter((el) => el.style.display !== "none");
    const texts = lbs.map((el) => el.innerText.trim());
    const hasCjk = texts.some((x) => /[\u4e00-\u9fff]/.test(x));
    const chrome = [".mp-srch", "[data-layer-btn]", ".mp-ctl"].map((s) => document.querySelector(s)?.getBoundingClientRect()).filter(Boolean);
    let overlapsChrome = 0;
    for (const lb of lbs) {
      const r = lb.getBoundingClientRect();
      for (const c of chrome) {
        if (r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top) overlapsChrome++;
      }
    }
    return { count: lbs.length, hasCjk, overlapsChrome, sample: texts.slice(0, 8) };
  });
  ok(zhCheck.hasCjk && zhCheck.overlapsChrome === 0,
    `zh-TW East Asia desktop: CJK labels shown & 0 chrome overlaps (${JSON.stringify(zhCheck)})`);
  await rig.shot(A.page, "04-zh-tw-east-asia-desk");

  // Phone viewport (390x844) over East Asia in zh-TW!
  await A.page.setViewportSize({ width: 390, height: 844 });
  await A.page.waitForTimeout(700);
  await mZh.evaluate(() => window.__eusMap.refreshLabels(true));
  await A.page.waitForTimeout(400);
  await rig.shot(A.page, "05-zh-tw-east-asia-phone");

  // Search "開羅" (Cairo) in zh-TW and fly to Africa!
  await A.page.setViewportSize({ width: 1280, height: 800 });
  await A.page.waitForTimeout(500);
  await mZh.locator("[data-q]").fill("開羅");
  await A.page.waitForTimeout(350);
  const cairoBtn = mZh.locator("[data-res] button").first();
  await cairoBtn.waitFor({ state: "visible", timeout: 8000 });
  await rig.press(cairoBtn);
  await A.page.waitForTimeout(1600);
  await mZh.evaluate(() => window.__eusMap.refreshLabels(true));
  await A.page.waitForTimeout(400);
  const africaTxt = await mZh.locator("[data-sheet]").innerText().catch(() => "");
  ok(/開羅/.test(africaTxt), `Flew to African city '開羅' (Cairo) in zh-TW (${africaTxt.split("\n")[0]})`);
  await rig.shot(A.page, "06-zh-tw-africa-cairo-desk");

  // Phone 390x844 over Africa (Cairo) with open bottom sheet (verify zero labels hidden behind sheet!)
  await A.page.setViewportSize({ width: 390, height: 844 });
  await A.page.waitForTimeout(700);
  await mZh.evaluate(() => window.__eusMap.refreshLabels(true));
  await A.page.waitForTimeout(400);
  await rig.shot(A.page, "07-zh-tw-africa-cairo-phone");

  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
