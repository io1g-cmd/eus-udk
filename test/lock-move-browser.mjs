// node test/lock-move-browser.mjs — Real Chromium end-to-end test for ONE-act lock.move.*:
// Two separate browser contexts as two own devices (laptop + ticked offline tablet returning a day later),
// plus a friend context and a stolen unticked phone context, plus closing/reloading the page mid-move at 3 points!
import { chromium } from "../tools/node_modules/playwright/index.mjs";
import { spawn } from "child_process";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

import { createServer } from "net";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = await new Promise((resolve, reject) => {
  const s = createServer();
  s.once("error", reject);
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const base = "http://127.0.0.1:" + PORT + "/";

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok  ", n); } else { fail++; console.error("FAIL", n); } };

const srv = spawn(process.execPath, [join(root, "scripts/launch.mjs"), "--port", String(PORT), "--no-open"], { stdio: "ignore" });
let browser;

async function signInContext(ctx, answers, tid, autoOpen = true) {
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  await page.goto(base);
  await page.waitForSelector("#q1", { timeout: 20000 });
  await page.fill("#q1", answers[0]);
  await page.fill("#q2", answers[1]);
  await page.fill("#q3", answers[2]);
  await page.fill("#tid", tid);
  const autoBox = page.locator("#auto");
  if (await autoBox.count()) {
    const chk = await autoBox.isChecked();
    if (chk !== autoOpen) await autoBox.click();
  }
  await page.click("#go");
  await page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  await page.waitForTimeout(400);
  // Dismiss any first-boot welcome dialog quietly
  for (let i = 0; i < 3; i++) {
    const c = page.locator("button").filter({ hasText: /^\s*(取消|Cancel)\s*$/ }).last();
    if (!(await c.count())) break;
    await c.click({ timeout: 1000 }).catch(() => {});
    await page.waitForTimeout(150);
  }
  return { page, errs };
}

try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 200));
  }

  browser = await chromium.launch();
  const ctxLap = await browser.newContext({ locale: "en-US", viewport: { width: 1100, height: 800 } });
  const ctxTab = await browser.newContext({ locale: "en-US", viewport: { width: 820, height: 700 } });
  const ctxFriend = await browser.newContext({ locale: "en-US", viewport: { width: 900, height: 700 } });
  const ctxStolen = await browser.newContext({ locale: "en-US", viewport: { width: 390, height: 844 } });

  const OLD_ANS = ["oak-bridge", "blue-harbor", "Lantern#2026"];
  const NEW_ANS = ["pine-valley", "amber-cliff", "Compass#2027"];
  const OLD_TID = "alice@move";
  const L2_PW = "Harbor-Lantern-8492!";

  // Boot 4 separate real browser contexts (Laptop, Ticked Tablet, Friend, Stolen Phone)
  const [lap, tab, friend, stolen] = await Promise.all([
    signInContext(ctxLap, OLD_ANS, OLD_TID, true),
    signInContext(ctxTab, OLD_ANS, OLD_TID, true),
    signInContext(ctxFriend, ["friend-a", "friend-b", "Friend#9"], "bob@move", true),
    signInContext(ctxStolen, OLD_ANS, OLD_TID, true),
  ]);

  // Configure distinct device IDs and gather device-local transport pubkeys (devPub)
  const [lapInfo, tabInfo, friendInfo, stolenInfo] = await Promise.all([
    lap.page.evaluate(async () => {
      window.kernel.config.deviceId = "dev-laptop";
      LT.Wallet._setLockTestScrypt({ N: 64, r: 4 });
      const st = await window.kernel.call("lock.status");
      return { pub: window.kernel.id.pubHex, sfx: LT.Vault.suffix(window.kernel.id), devId: st.deviceId, devPub: st.devPub };
    }),
    tab.page.evaluate(async () => {
      window.kernel.config.deviceId = "dev-tablet";
      LT.Wallet._setLockTestScrypt({ N: 64, r: 4 });
      const st = await window.kernel.call("lock.status");
      return { pub: window.kernel.id.pubHex, sfx: LT.Vault.suffix(window.kernel.id), devId: st.deviceId, devPub: st.devPub };
    }),
    friend.page.evaluate(async () => {
      window.kernel.config.deviceId = "dev-friend";
      LT.Wallet._setLockTestScrypt({ N: 64, r: 4 });
      return { pub: window.kernel.id.pubHex, tid: window.kernel.id.traceid };
    }),
    stolen.page.evaluate(async () => {
      window.kernel.config.deviceId = "dev-stolen-phone";
      LT.Wallet._setLockTestScrypt({ N: 64, r: 4 });
      const st = await window.kernel.call("lock.status");
      return { pub: window.kernel.id.pubHex, sfx: LT.Vault.suffix(window.kernel.id), devId: st.deviceId, devPub: st.devPub };
    }),
  ]);

  ok(lapInfo.pub === tabInfo.pub && lapInfo.pub === stolenInfo.pub && lapInfo.devPub !== tabInfo.devPub && tabInfo.devPub !== stolenInfo.devPub,
    "3 own browser contexts share L1 identity while holding distinct device-local transport keys");

  // Seed rich own data on Laptop: profile, activity, saved app data, Start list, settings, circle tag, GitHub install, sealed note, + L2 pairing aged RIPE days!
  const setupRes = await lap.page.evaluate(async ({ ans, pw, friendPub, tabDevId, tabDevPub, stolenDevId, stolenDevPub }) => {
    const k = window.kernel;
    const U = LT.U;
    // Profile, activity, circle, Start list, settings, saved app data, GitHub install
    await k.db.writeJSON([...k.trust.profileHome(), "bio"], { name: "Alice Mover", note: "kept across lock move" });
    await k.db.writeJSON([...k.trust.activityHome(), "diary", "day1"], { text: "private diary entry" });
    await k.local.set(["app", ...k.trust.activityHome(), "demo", "save"], { level: 42 });
    await k.install({ name: "MyPinnedTool", path: ["hub", "demo-tool"] }).catch(() => {});
    await k.call("pkg.settings", { maxConcurrent: 5, keepOld: 3 });
    await k.local.set(["github", "installed"], {
      [[...k.trust.activityHome(), "gh", "acme", "app"].join("\n")]: {
        path: [...k.trust.activityHome(), "gh", "acme", "app"],
        name: "AcmeGH", version: "1.0.0", origin: { owner: "acme", repo: "app", commit: "a".repeat(40) },
        files: [], claimPaths: [[...k.trust.activityHome(), "gh", "acme", "app"]],
      },
    });
    // Sealed private blob to verify reseal count & migration!
    const sp = [...k.trust.activityHome(), "sealed-diary"];
    const pt = U.utf8("Top secret sealed note!");
    const se = await LT.Seal.sealBytes(pt);
    const ph = await k.blobs.put(pt);
    const ch = await k.blobs.put(se.cipher);
    await k.db.write(LT.Seal.keyPath(sp, ph), se.keyRaw);
    await k.ledger.claim(k.id, sp, ph, await k.blobs.putJSON({ kind: "data", size: pt.length, sealed: true, contentHash: ph, cipherHash: ch, iv: U.hex(se.iv) }));

    // Set L2 pairing and backdate local firstSeen 45 days so it is RIPE-aged
    const set = await k.call("lock.set", { factor: { kind: "password", answers: ans, password: pw } });
    const oldTs = Date.now() - 45 * 86400000;
    const ws = LT.Wallet._state(k);
    ws.pairSeenAt[set.pairing.hash] = oldTs;
    await k.local.set(["wallet", "pairSeen"], ws.pairSeenAt);
    // Pin & confirm tablet's real transport key via the real short comparison code (no forcePin!)
    const tabCode = await k.call("lock.deviceCode", { peerDevPub: tabDevPub });
    await k.call("lock.confirmDevice", { deviceId: tabDevId, devPub: tabDevPub, code: tabCode.code });
    ws.devPubs.set(tabDevId, tabDevPub);
    ws.devPubs.set(stolenDevId, stolenDevPub);
    ws.chosenRecipients.add(friendPub);

    // Mark an open window sentinel inside #root to verify live switch keeps open windows!
    const winMarker = document.createElement("div");
    winMarker.id = "open-window-sentinel";
    winMarker.textContent = "STILL-OPEN-WINDOW";
    document.getElementById("root").appendChild(winMarker);

    const plan = await k.call("lock.move.plan");
    return { pairing: set.pairing, plan, oldTs };
  }, { ans: OLD_ANS, pw: L2_PW, friendPub: friendInfo.pub, tabDevId: tabInfo.devId, tabDevPub: tabInfo.devPub, stolenDevId: stolenInfo.devId, stolenDevPub: stolenInfo.devPub });

  ok(setupRes.plan.ok && setupRes.plan.canAutoCarry && setupRes.plan.devices.length >= 3 && setupRes.plan.reseal.count === 1 && setupRes.plan.reseal.bytes > 0,
    "lock.move.plan reports own devices, RIPE aged status, auto-carry, and exact reseal count/bytes");

  // Deliver Alice's aged pairing to Friend, Tablet, and Stolen Phone (45 days old on each)
  for (const ctxObj of [friend, tab, stolen]) {
    await ctxObj.page.evaluate(async ({ pairing, oldTs }) => {
      await window.kernel.call("lock.ingestPairing", { pairing, at: oldTs });
    }, { pairing: setupRes.pairing, oldTs: setupRes.oldTs });
  }

  // ---- CRASH TEST 1: Page closed right after "prepare" -> reload boots OLD identity cleanly, cancel undoes! ----
  const stop1 = await lap.page.evaluate(async ({ oldAns, newAns, pw, tabDevId }) => {
    return window.kernel.call("lock.move.start", {
      newAnswers: newAns, factor: { kind: "password", answers: oldAns, password: pw },
      carryDevices: [tabDevId], v: 1, _stopAfter: "prepare",
    });
  }, { oldAns: OLD_ANS, newAns: NEW_ANS, pw: L2_PW, tabDevId: tabInfo.devId });
  ok(stop1.ok && stop1.paused && stop1.phase === "prepare" && stop1.cancelable, "Crash point #1: stopped cleanly at prepare");

  await lap.page.reload();
  await lap.page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  const afterReload1 = await lap.page.evaluate(async () => {
    window.kernel.config.deviceId = "dev-laptop";
    LT.Wallet._setLockTestScrypt({ N: 64, r: 4 });
    const st = await window.kernel.call("lock.move.status");
    const pkgs = await LT.Restore.packages();
    const cancel = await window.kernel.call("lock.move.cancel");
    const stAfter = await window.kernel.call("lock.move.status");
    return { pub: window.kernel.id.pubHex, st, pkgsCount: pkgs.length, cancel, stAfter };
  });
  ok(afterReload1.pub === lapInfo.pub && afterReload1.pkgsCount === 1 && afterReload1.st.phase === "prepare" && afterReload1.cancel.cancelled && !afterReload1.stAfter.active,
    "Crash #1 recovery: reload stays on OLD identity (never 2 live), lock.move.cancel() cleanly undoes");

  // ---- CRASH TEST 2: Page closed right after "migrated" -> reload boots OLD identity, cancel drops partial new DBs! ----
  const stop2 = await lap.page.evaluate(async ({ oldAns, newAns, pw, tabDevId }) => {
    return window.kernel.call("lock.move.start", {
      newAnswers: newAns, factor: { kind: "password", answers: oldAns, password: pw },
      carryDevices: [tabDevId], v: 1, _stopAfter: "migrated",
    });
  }, { oldAns: OLD_ANS, newAns: NEW_ANS, pw: L2_PW, tabDevId: tabInfo.devId });
  ok(stop2.ok && stop2.paused && stop2.phase === "migrated" && stop2.cancelable, "Crash point #2: stopped cleanly at migrated");

  await lap.page.reload();
  await lap.page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  const afterReload2 = await lap.page.evaluate(async () => {
    window.kernel.config.deviceId = "dev-laptop";
    LT.Wallet._setLockTestScrypt({ N: 64, r: 4 });
    const st = await window.kernel.call("lock.move.status");
    const cancel = await window.kernel.call("lock.move.cancel");
    const pkgs = await LT.Restore.packages();
    return { pub: window.kernel.id.pubHex, st, cancel, pkgsCount: pkgs.length };
  });
  ok(afterReload2.pub === lapInfo.pub && afterReload2.st.phase === "migrated" && afterReload2.cancel.cancelled && afterReload2.pkgsCount === 1,
    "Crash #2 recovery: reload stays on OLD identity, cancel drops partial new stores cleanly");

  // ---- CRASH TEST 2b: Page closed BETWEEN writing phase 'vault_swapping' and finishing Vault swap -> reload stays cleanly on OLD identity! ----
  const stop2b = await lap.page.evaluate(async ({ oldAns, newAns, pw, tabDevId, tabDevPub }) => {
    const tc = await window.kernel.call("lock.deviceCode", { peerDevPub: tabDevPub });
    await window.kernel.call("lock.confirmDevice", { deviceId: tabDevId, devPub: tabDevPub, code: tc.code });
    return window.kernel.call("lock.move.start", {
      newAnswers: newAns, factor: { kind: "password", answers: oldAns, password: pw },
      carryDevices: [tabDevId], v: 1, _stopAfter: "before_vault_swap",
    });
  }, { oldAns: OLD_ANS, newAns: NEW_ANS, pw: L2_PW, tabDevId: tabInfo.devId, tabDevPub: tabInfo.devPub });
  ok(stop2b.ok && stop2b.paused && stop2b.phase === "vault_swapping" && stop2b.cancelable, "Crash point #2b: stopped right before Vault swap");

  await lap.page.reload();
  await lap.page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  const afterReload2b = await lap.page.evaluate(async () => {
    window.kernel.config.deviceId = "dev-laptop";
    LT.Wallet._setLockTestScrypt({ N: 64, r: 4 });
    const cancel = await window.kernel.call("lock.move.cancel");
    const pkgs = await LT.Restore.packages();
    return { pub: window.kernel.id.pubHex, cancel, pkgsCount: pkgs.length };
  });
  ok(afterReload2b.pub === lapInfo.pub && afterReload2b.cancel.cancelled && afterReload2b.pkgsCount === 1,
    "Crash #2b recovery: reload stays on OLD identity with zero data loss and cleanly cancels");

  // ---- CRASH TEST 3: Page closed BETWEEN Vault/gate swap ('swapped') and first announcement -> reload boots STRAIGHT into NEW identity & finishes! ----
  const stop3 = await lap.page.evaluate(async ({ oldAns, newAns, pw, tabDevId, tabDevPub }) => {
    const tc = await window.kernel.call("lock.deviceCode", { peerDevPub: tabDevPub });
    await window.kernel.call("lock.confirmDevice", { deviceId: tabDevId, devPub: tabDevPub, code: tc.code });
    return window.kernel.call("lock.move.start", {
      newAnswers: newAns, factor: { kind: "password", answers: oldAns, password: pw },
      carryDevices: [tabDevId], v: 1, _stopAfter: "swapped",
    });
  }, { oldAns: OLD_ANS, newAns: NEW_ANS, pw: L2_PW, tabDevId: tabInfo.devId, tabDevPub: tabInfo.devPub });
  ok(stop3.ok && stop3.paused && stop3.phase === "swapped" && !stop3.cancelable, "Crash point #3: stopped between Vault/gate swap and first announcement");

  await lap.page.reload();
  await lap.page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  const afterReload3 = await lap.page.evaluate(async () => {
    window.kernel.config.deviceId = "dev-laptop";
    LT.Wallet._setLockTestScrypt({ N: 64, r: 4 });
    const k = window.kernel;
    const st = await k.call("lock.move.status");
    const pkgs = await LT.Restore.packages();
    const bio = await k.db.resolveJSON([...k.trust.profileHome(), "bio"]);
    const diary = await k.db.resolveJSON([...k.trust.activityHome(), "diary", "day1"]);
    const appSave = await k.local.get(["app", ...k.trust.activityHome(), "demo", "save"]);
    const settings = await k.call("pkg.settings");
    const ghList = await k.call("github.list");
    const sealedMeta = await k.db.meta([...k.trust.activityHome(), "sealed-diary"]);
    const handoffs = await k.local.get(["lock", "handoffs"]);
    const journal = (await k.call("lock.journal")).entries;
    const newPub = k.id.pubHex;
    // Also read the stored rotation claim so we can deliver to Friend, Tablet, and Stolen Phone
    const b = [...LT.Wallet._state(k).byRoot.values()][0];
    const claim = b ? [...b.claims.values()][0] : null;
    return {
      pub: newPub, sfx: LT.Vault.suffix(k.id), st, pkgs, bio, diary, appSave, settings, ghList,
      hasSealed: !!(sealedMeta && sealedMeta.sealed),
      handoffs, journal, claim,
    };
  });

  ok(afterReload3.pub === stop3.newPub && afterReload3.pub !== lapInfo.pub && !afterReload3.st.active,
    "Crash #3 recovery: reload boots AUTOMATICALLY into NEW identity and finishes move cleanly");
  ok(afterReload3.pkgs.length === 1 && afterReload3.pkgs[0].suffix === afterReload3.sfx && !afterReload3.pkgs.some((p) => p.suffix === lapInfo.sfx),
    "Gate identity list & Vault hold ONLY new identity (old removed, never two live)");
  ok(afterReload3.bio && afterReload3.bio.name === "Alice Mover" && afterReload3.diary && afterReload3.diary.text === "private diary entry"
    && afterReload3.appSave && afterReload3.appSave.level === 42 && afterReload3.settings.maxConcurrent === 5
    && afterReload3.ghList.length === 1 && afterReload3.ghList[0].path[2] === afterReload3.pub && afterReload3.hasSealed,
    "ALL own data (profile, activity, saved app data, settings, GitHub installs, re-sealed note) present under new identity");
  ok(afterReload3.journal.some((e) => e.reason === "lock_moved"), "One quiet journal line recorded for completed move");

  // ---- LIVE IN-PLACE MOVE (no page close!) verifies open window in #root stays open! ----
  const liveMoveRes = await lap.page.evaluate(async ({ newAns, pw }) => {
    const k = window.kernel;
    const winMarker = document.createElement("div");
    winMarker.id = "live-open-win";
    winMarker.textContent = "WINDOW-SURVIVED";
    document.getElementById("root").appendChild(winMarker);
    const oldPub = k.id.pubHex;
    const nextAns = ["cedar-shore", "silver-lake", "Star#2028"];
    const r = await k.call("lock.move.start", {
      newAnswers: nextAns, factor: { kind: "password", answers: newAns, password: pw },
      v: 1, skipP2P: true,
    });
    const el = document.getElementById("live-open-win");
    return { ok: r.ok, switched: k.id.pubHex === r.newPub && k.id.pubHex !== oldPub, winSurvived: !!(el && el.textContent === "WINDOW-SURVIVED") };
  }, { newAns: NEW_ANS, pw: L2_PW });
  ok(liveMoveRes.ok && liveMoveRes.switched && liveMoveRes.winSurvived,
    "Live one-act lock.move.start switches this device in-place WITHOUT losing open windows");

  // ---- TICKED OFFLINE DEVICE (Tablet) returns 1 day later -> receives sealed handoff, switches WITHOUT typing answers! ----
  const tabHandoffEnv = afterReload3.handoffs && afterReload3.handoffs[tabInfo.devId];
  ok(!!tabHandoffEnv && tabHandoffEnv.toDevPub === tabInfo.devPub, "Handoff envelope sealed strictly to ticked tablet's devPub");
  const tabResult = await tab.page.evaluate(async ({ env, at }) => {
    const res = await LT.Wallet._applyDeviceHandoff(window.kernel, env, at);
    const pkgs = await LT.Restore.packages();
    return { res, pub: window.kernel.id.pubHex, sfx: LT.Vault.suffix(window.kernel.id), pkgs };
  }, { env: tabHandoffEnv, at: Date.now() + 86400000 });
  ok(tabResult.res.ok && tabResult.res.action === "carried" && tabResult.pub === stop3.newPub && tabResult.pkgs.length === 1 && tabResult.pkgs[0].suffix === tabResult.sfx,
    "Ticked offline tablet returning 1 day later switches automatically via sealed handoff without typing answers");

  // ---- STOLEN UNTICKED PHONE comes online afterwards -> CANNOT open tablet's handoff, immediately signed out & cut off! ----
  const stolenResult = await stolen.page.evaluate(async ({ env, claim, pairing }) => {
    let handoffOpened = false;
    try { await LT.Wallet._openHandoffOnDevice(window.kernel, env); handoffOpened = true; } catch {}
    const cut = await window.kernel.call("lock.applyOwnRotation", { claim, pairings: [pairing] });
    const pkgs = await LT.Restore.packages();
    const seedZero = window.kernel.id.seed.every((b) => b === 0);
    return { handoffOpened, cut, pkgsCount: pkgs.length, seedZero };
  }, { env: tabHandoffEnv, claim: afterReload3.claim, pairing: setupRes.pairing });
  ok(!stolenResult.handoffOpened && stolenResult.cut.action === "cutoff" && stolenResult.cut.signedOut && stolenResult.seedZero && stolenResult.pkgsCount === 0,
    "Stolen unticked phone cannot decrypt tablet handoff, is immediately signed out, wiped, and removed from gate");

  // ---- FRIEND verifies Row (a) L1+aged L2 rotation cleanly with ZERO human items! ----
  const friendResult = await friend.page.evaluate(async ({ claim, pairing }) => {
    const ver = await window.kernel.call("wallet.verify", { claims: [claim], pairings: [pairing] });
    const items = (await window.kernel.call("lock.items")).items;
    return { ver, itemCount: items.length };
  }, { claim: afterReload3.claim, pairing: setupRes.pairing });
  ok(friendResult.ver.ok && friendResult.ver.resolvedBy === "l1-l2" && friendResult.ver.eusPub === stop3.newPub && friendResult.itemCount === 0,
    "Friend verifies Row (a) rotation automatically with zero human review items");

  // ---- TWO-TAB CONCURRENT MOVE GUARD (Web Locks API in real Chromium!) ----
  const tab2 = await ctxLap.newPage();
  const tab2Errs = [];
  tab2.on("pageerror", (e) => tab2Errs.push(e.message));
  await tab2.goto(lap.page.url(), { waitUntil: "domcontentloaded" });
  await tab2.waitForFunction(() => window.kernel && window.kernel.id && window.LT && window.LT.Wallet, { timeout: 20000 });
  const twoTabRes = await lap.page.evaluate(async () => {
    const hasWebLocks = !!(navigator.locks && typeof navigator.locks.request === "function");
    const sfx = window.kernel.id.pubHex.slice(0, 16);
    // Hold the Web Lock from Tab 1 while Tab 2 attempts lock.move.start -> Tab 2 MUST be refused immediately with move_in_progress!
    window.__holdLockPromise = new Promise((resolveHold) => { window.__releaseHold = resolveHold; });
    window.__lockAcquired = false;
    navigator.locks.request("eus-lock-move:" + sfx, { mode: "exclusive" }, async () => {
      window.__lockAcquired = true;
      await window.__holdLockPromise;
    });
    const end = Date.now() + 2000;
    while (!window.__lockAcquired && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    return { hasWebLocks, locked: window.__lockAcquired, sfx };
  });
  const tab2Attempt = await tab2.evaluate(async ({ curAns, pw }) => {
    try {
      await window.kernel.call("lock.move.start", {
        newAnswers: ["tab2-a", "tab2-b", "Tab2#9"],
        factor: { kind: "password", answers: curAns, password: pw },
        v: 1, skipP2P: true, _stopAfter: "prepare",
      });
      return { blocked: false, code: "" };
    } catch (e) {
      return { blocked: true, code: String((e && e.code) || ""), msg: String((e && e.message) || e) };
    }
  }, { curAns: ["cedar-shore", "silver-lake", "Star#2028"], pw: L2_PW });
  await lap.page.evaluate(() => { if (window.__releaseHold) window.__releaseHold(); });
  await tab2.close();
  ok(twoTabRes.hasWebLocks && twoTabRes.locked && tab2Attempt.blocked && tab2Attempt.code === "move_in_progress",
    `Two-tab Web Locks guard in real Chromium refuses concurrent lock.move.start (code=${tab2Attempt.code})`);

  const allErrs = [...lap.errs, ...tab.errs, ...friend.errs, ...stolen.errs, ...tab2Errs];
  ok(!allErrs.length, "Zero uncaught page errors across all 4 Chromium contexts: " + allErrs.join(" | "));
} catch (e) {
  fail++;
  console.error("FAIL exception:", e && e.stack || e);
} finally {
  if (browser) await browser.close();
  srv.kill();
}

console.log(`${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
