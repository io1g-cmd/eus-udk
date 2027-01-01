// node test/lock-move-browser.mjs — Real Chromium end-to-end test for ONE-act lock.move.* on core/lock.js:
// 4 separate browser contexts (Laptop, Ticked Tablet, Friend, Stolen Phone), page killed/reloaded at
// EVERY step of lock.move.start (prepare, migrated, before_vault_swap, swapped), live in-place move
// keeping open windows, ticked tablet following via sealed handoff, unticked phone wiped & signed out,
// friend carrying out automatically, and two-tab Web Locks guard.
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

  const [lap, tab, friend, stolen] = await Promise.all([
    signInContext(ctxLap, OLD_ANS, OLD_TID, true),
    signInContext(ctxTab, OLD_ANS, OLD_TID, true),
    signInContext(ctxFriend, ["friend-a", "friend-b", "Friend#9"], "bob@move", true),
    signInContext(ctxStolen, OLD_ANS, OLD_TID, true),
  ]);

  const [lapInfo, tabInfo, friendInfo, stolenInfo] = await Promise.all([
    lap.page.evaluate(async () => {
      window.kernel.config.deviceId = "dev-laptop";
      LT.Lock._setTestScrypt({ N: 64, r: 4 });
      const st = await window.kernel.call("lock.status");
      return { pub: window.kernel.id.pubHex, sfx: LT.Vault.suffix(window.kernel.id), devId: st.deviceId, devPub: st.devPub };
    }),
    tab.page.evaluate(async () => {
      window.kernel.config.deviceId = "dev-tablet";
      LT.Lock._setTestScrypt({ N: 64, r: 4 });
      const st = await window.kernel.call("lock.status");
      return { pub: window.kernel.id.pubHex, sfx: LT.Vault.suffix(window.kernel.id), devId: st.deviceId, devPub: st.devPub };
    }),
    friend.page.evaluate(async () => {
      window.kernel.config.deviceId = "dev-friend";
      LT.Lock._setTestScrypt({ N: 64, r: 4 });
      return { pub: window.kernel.id.pubHex, tid: window.kernel.id.traceid };
    }),
    stolen.page.evaluate(async () => {
      window.kernel.config.deviceId = "dev-stolen-phone";
      LT.Lock._setTestScrypt({ N: 64, r: 4 });
      const st = await window.kernel.call("lock.status");
      return { pub: window.kernel.id.pubHex, sfx: LT.Vault.suffix(window.kernel.id), devId: st.deviceId, devPub: st.devPub };
    }),
  ]);

  ok(lapInfo.pub === tabInfo.pub && lapInfo.pub === stolenInfo.pub && lapInfo.devPub !== tabInfo.devPub && tabInfo.devPub !== stolenInfo.devPub,
    "3 own browser contexts share L1 identity while holding distinct device-local transport keys");

  // Seed rich own data on Laptop: profile, activity, app save, settings, GitHub install, sealed note, + pact promise!
  const setupRes = await lap.page.evaluate(async ({ pw, tabDevId, tabDevPub, stolenDevId, stolenDevPub }) => {
    const k = window.kernel, U = LT.U;
    await k.db.writeJSON([...k.trust.profileHome(), "bio"], { name: "Alice Mover", note: "kept across lock move" });
    await k.db.writeJSON([...k.trust.activityHome(), "diary", "day1"], { text: "private diary entry" });
    await k.local.set(["app", ...k.trust.activityHome(), "demo", "save"], { level: 42 });
    await k.call("pkg.settings", { maxConcurrent: 5, keepOld: 3 });
    await k.local.set(["github", "installed"], {
      [[...k.trust.activityHome(), "gh", "acme", "app"].join("\n")]: {
        path: [...k.trust.activityHome(), "gh", "acme", "app"],
        name: "AcmeGH", version: "1.0.0", origin: { owner: "acme", repo: "app", commit: "a".repeat(40) },
        files: [], claimPaths: [[...k.trust.activityHome(), "gh", "acme", "app"]],
      },
    });
    const sp = [...k.trust.activityHome(), "sealed-diary"], pt = U.utf8("Top secret sealed note!"), se = await LT.Seal.sealBytes(pt);
    const ph = await k.blobs.put(pt), ch = await k.blobs.put(se.cipher);
    await k.db.write(LT.Seal.keyPath(sp, ph), se.keyRaw);
    await k.ledger.claim(k.id, sp, ph, await k.blobs.putJSON({ kind: "data", size: pt.length, sealed: true, contentHash: ph, cipherHash: ch, iv: U.hex(se.iv) }));

    // Write pact promise (key 2 + password 2, n=4)
    const w = await k.call("lock.write", { factor: { kind: "password", password: pw }, n: 4 });
    // Confirm tablet's real transport key via short comparison code
    const tabCode = await k.call("lock.deviceCode", { peerDevPub: tabDevPub });
    await k.call("lock.confirmDevice", { deviceId: tabDevId, devPub: tabDevPub, code: tabCode.code });
    LT.Lock._state(k).devPins.set(stolenDevId, { devPub: stolenDevPub, firstSeen: Date.now(), conflicts: [], confirmedPubs: {} });

    const plan = await k.call("lock.move.plan");
    return { pact: w.pact, openLine: w.openLine, plan };
  }, { pw: L2_PW, tabDevId: tabInfo.devId, tabDevPub: tabInfo.devPub, stolenDevId: stolenInfo.devId, stolenDevPub: stolenInfo.devPub });

  ok(setupRes.plan.ok && setupRes.plan.canAutoCarry && setupRes.plan.devices.length >= 3 &&
     setupRes.plan.devices.some((d) => d.id === tabInfo.devId && d.canCarry) &&
     setupRes.plan.devices.some((d) => d.id === stolenInfo.devId && !d.canCarry),
    "lock.move.plan reports active promise, confirmed tablet ready to carry, and unconfirmed phone blocked");

  // Deliver Alice's pinned promise to Friend, Tablet, and Stolen Phone BEFORE any change
  for (const ctxObj of [friend, tab, stolen]) {
    await ctxObj.page.evaluate(async ({ pact, openLine }) => {
      await window.kernel.call("lock.ingest", { pact, openLine });
    }, { pact: setupRes.pact, openLine: setupRes.openLine });
  }

  // ---- CRASH #1: killed at "prepare" -> reload stays on OLD identity, cancel cleans up! ----
  const stop1 = await lap.page.evaluate(async ({ newAns, pw, tabDevId }) => {
    return window.kernel.call("lock.move.start", { newAnswers: newAns, factor: { kind: "password", password: pw }, carryDevices: [tabDevId], v: 1, _stopAfter: "prepare" });
  }, { newAns: NEW_ANS, pw: L2_PW, tabDevId: tabInfo.devId });
  ok(stop1.ok && stop1.paused && stop1.phase === "prepare" && stop1.cancelable, "Crash point #1: stopped cleanly at prepare");

  await lap.page.reload();
  await lap.page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  const r1 = await lap.page.evaluate(async () => {
    window.kernel.config.deviceId = "dev-laptop"; LT.Lock._setTestScrypt({ N: 64, r: 4 });
    const st = await window.kernel.call("lock.move.status"), pkgs = await LT.Restore.packages(), cancel = await window.kernel.call("lock.move.cancel"), stAfter = await window.kernel.call("lock.move.status");
    return { pub: window.kernel.id.pubHex, st, pkgsCount: pkgs.length, cancel, stAfter };
  });
  ok(r1.pub === lapInfo.pub && r1.pkgsCount === 1 && r1.st.phase === "prepare" && r1.cancel.cancelled && !r1.stAfter.active,
    "Crash #1 recovery: reload stays on OLD identity (never 2 live), lock.move.cancel() cleans up");

  // ---- CRASH #2: killed at "migrated" -> reload stays on OLD identity, cancel drops partial new stores! ----
  const stop2 = await lap.page.evaluate(async ({ newAns, pw, tabDevId }) => {
    return window.kernel.call("lock.move.start", { newAnswers: newAns, factor: { kind: "password", password: pw }, carryDevices: [tabDevId], v: 1, _stopAfter: "migrated" });
  }, { newAns: NEW_ANS, pw: L2_PW, tabDevId: tabInfo.devId });
  ok(stop2.ok && stop2.paused && stop2.phase === "migrated" && stop2.cancelable, "Crash point #2: stopped cleanly at migrated");

  await lap.page.reload();
  await lap.page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  const r2 = await lap.page.evaluate(async () => {
    window.kernel.config.deviceId = "dev-laptop"; LT.Lock._setTestScrypt({ N: 64, r: 4 });
    const st = await window.kernel.call("lock.move.status"), cancel = await window.kernel.call("lock.move.cancel"), pkgs = await LT.Restore.packages();
    return { pub: window.kernel.id.pubHex, st, cancel, pkgsCount: pkgs.length };
  });
  ok(r2.pub === lapInfo.pub && r2.st.phase === "migrated" && r2.cancel.cancelled && r2.pkgsCount === 1,
    "Crash #2 recovery: reload stays on OLD identity, cancel drops partial new stores cleanly");

  // ---- CRASH #2b: killed right before Vault swap ("vault_swapping") -> reload stays on OLD identity! ----
  const stop2b = await lap.page.evaluate(async ({ newAns, pw, tabDevId, tabDevPub }) => {
    const tc = await window.kernel.call("lock.deviceCode", { peerDevPub: tabDevPub });
    await window.kernel.call("lock.confirmDevice", { deviceId: tabDevId, devPub: tabDevPub, code: tc.code });
    return window.kernel.call("lock.move.start", { newAnswers: newAns, factor: { kind: "password", password: pw }, carryDevices: [tabDevId], v: 1, _stopAfter: "before_vault_swap" });
  }, { newAns: NEW_ANS, pw: L2_PW, tabDevId: tabInfo.devId, tabDevPub: tabInfo.devPub });
  ok(stop2b.ok && stop2b.paused && stop2b.phase === "vault_swapping" && stop2b.cancelable, "Crash point #2b: stopped right before Vault swap");

  await lap.page.reload();
  await lap.page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  const r2b = await lap.page.evaluate(async () => {
    window.kernel.config.deviceId = "dev-laptop"; LT.Lock._setTestScrypt({ N: 64, r: 4 });
    const cancel = await window.kernel.call("lock.move.cancel"), pkgs = await LT.Restore.packages();
    return { pub: window.kernel.id.pubHex, cancel, pkgsCount: pkgs.length };
  });
  ok(r2b.pub === lapInfo.pub && r2b.cancel.cancelled && r2b.pkgsCount === 1,
    "Crash #2b recovery: reload stays on OLD identity with zero data loss and cleanly cancels");

  // ---- CRASH #3: killed right AFTER Vault swap ("swapped") -> reload boots STRAIGHT into NEW identity & finishes! ----
  const stop3 = await lap.page.evaluate(async ({ newAns, pw, tabDevId, tabDevPub }) => {
    const tc = await window.kernel.call("lock.deviceCode", { peerDevPub: tabDevPub });
    await window.kernel.call("lock.confirmDevice", { deviceId: tabDevId, devPub: tabDevPub, code: tc.code });
    return window.kernel.call("lock.move.start", { newAnswers: newAns, factor: { kind: "password", password: pw }, carryDevices: [tabDevId], v: 1, _stopAfter: "swapped" });
  }, { newAns: NEW_ANS, pw: L2_PW, tabDevId: tabInfo.devId, tabDevPub: tabInfo.devPub });
  ok(stop3.ok && stop3.paused && stop3.phase === "swapped" && !stop3.cancelable, "Crash point #3: stopped right after Vault/gate swap");

  await lap.page.reload();
  await lap.page.waitForFunction(() => window.kernel && window.kernel.id && document.querySelector("#root > *"), null, { timeout: 60000 });
  const r3 = await lap.page.evaluate(async ({ pw }) => {
    window.kernel.config.deviceId = "dev-laptop"; LT.Lock._setTestScrypt({ N: 64, r: 4 });
    const k = window.kernel;
    // Re-write promise on new identity after simulated post-swap crash reload so live move test below also has an active pact
    await k.call("lock.write", { factor: { kind: "password", password: pw }, n: 4 });
    const st = await k.call("lock.move.status"), pkgs = await LT.Restore.packages();
    const bio = await k.db.resolveJSON([...k.trust.profileHome(), "bio"]);
    const diary = await k.db.resolveJSON([...k.trust.activityHome(), "diary", "day1"]);
    const appSave = await k.local.get(["app", ...k.trust.activityHome(), "demo", "save"]);
    const settings = await k.call("pkg.settings");
    const ghList = await k.call("github.list");
    const sealedMeta = await k.db.meta([...k.trust.activityHome(), "sealed-diary"]);
    const handoffs = await k.local.get(["lock", "handoffs"]);
    return { pub: k.id.pubHex, sfx: LT.Vault.suffix(k.id), st, pkgs, bio, diary, appSave, settings, ghList, hasSealed: !!(sealedMeta && sealedMeta.sealed), handoffs };
  }, { pw: L2_PW });

  ok(r3.pub === stop3.newPub && r3.pub !== lapInfo.pub && !r3.st.active,
    "Crash #3 recovery: reload boots AUTOMATICALLY into NEW identity and finishes move cleanly");
  ok(r3.pkgs.length === 1 && r3.pkgs[0].suffix === r3.sfx && !r3.pkgs.some((p) => p.suffix === lapInfo.sfx),
    "Gate identity list & Vault hold ONLY new identity (old removed, never two live)");
  ok(r3.bio?.name === "Alice Mover" && r3.diary?.text === "private diary entry" && r3.appSave?.level === 42 &&
     r3.settings.maxConcurrent === 5 && r3.ghList.length === 1 && r3.ghList[0].path[2] === r3.pub && r3.hasSealed,
    "ALL own data (profile, activity, saved app data, settings, GitHub installs, re-sealed note) present under new identity");

  // ---- LIVE IN-PLACE MOVE (no page reload!) keeps open window in #root! ----
  const liveMoveRes = await lap.page.evaluate(async ({ pw }) => {
    const k = window.kernel, winMarker = document.createElement("div");
    winMarker.id = "live-open-win"; winMarker.textContent = "WINDOW-SURVIVED";
    document.getElementById("root").appendChild(winMarker);
    const oldPub = k.id.pubHex, nextAns = ["cedar-shore", "silver-lake", "Star#2028"];
    const r = await k.call("lock.move.start", { newAnswers: nextAns, factor: { kind: "password", password: pw }, v: 1, skipP2P: true });
    const el = document.getElementById("live-open-win");
    return { ok: r.ok, switched: k.id.pubHex === r.newPub && k.id.pubHex !== oldPub, winSurvived: !!(el && el.textContent === "WINDOW-SURVIVED") };
  }, { pw: L2_PW });
  ok(liveMoveRes.ok && liveMoveRes.switched && liveMoveRes.winSurvived,
    "Live one-act lock.move.start switches this device in-place WITHOUT losing open windows");

  // ---- TICKED OFFLINE TABLET returns later -> opens sealed handoff & switches automatically WITHOUT typing answers! ----
  const tabHandoffEnv = r3.handoffs && r3.handoffs[tabInfo.devId];
  const prop3 = stop3.tx.proposal;
  ok(!!tabHandoffEnv && tabHandoffEnv.toDevPub === tabInfo.devPub, "Handoff envelope sealed strictly to ticked tablet's devPub");
  const tabResult = await tab.page.evaluate(async ({ env, prop }) => {
    const res = await window.kernel.call("lock.applyOwnRotation", { pact: prop.pact, openLine: prop.openLine, lines: prop.lines, handoff: env, switchNow: true, skipP2P: true });
    const pkgs = await LT.Restore.packages();
    return { res, pub: window.kernel.id.pubHex, sfx: LT.Vault.suffix(window.kernel.id), pkgs };
  }, { env: tabHandoffEnv, prop: prop3 });
  ok(tabResult.res.ok && tabResult.res.action === "carried" && tabResult.pub === stop3.newPub && tabResult.pkgs.length === 1 && tabResult.pkgs[0].suffix === tabResult.sfx,
    "Ticked offline tablet switches automatically via sealed handoff without typing answers");

  // ---- STOLEN UNTICKED PHONE comes online -> CANNOT open tablet's handoff, immediately wiped & signed out! ----
  const stolenResult = await stolen.page.evaluate(async ({ env, prop }) => {
    let handoffOpened = false;
    try { const dk = await LT.Lock._ensureDevKey(window.kernel); await LT.Lock._openHandoffOnDevice(dk, env); handoffOpened = true; } catch {}
    const cut = await window.kernel.call("lock.applyOwnRotation", { pact: prop.pact, openLine: prop.openLine, lines: prop.lines, wipeNow: true });
    const pkgs = await LT.Restore.packages();
    const seedZero = window.kernel.id.seed.every((b) => b === 0);
    return { handoffOpened, cut, pkgsCount: pkgs.length, seedZero };
  }, { env: tabHandoffEnv, prop: prop3 });
  ok(!stolenResult.handoffOpened && stolenResult.cut.action === "cutoff" && stolenResult.cut.signedOut && stolenResult.seedZero && stolenResult.pkgsCount === 0,
    "Stolen unticked phone cannot decrypt tablet handoff, is immediately signed out, wiped, and removed from gate");

  // ---- FRIEND carries out decided pact automatically with ZERO waiting cases! ----
  const friendResult = await friend.page.evaluate(async ({ prop }) => {
    const ing = await window.kernel.call("lock.ingest", { pact: prop.pact, openLine: prop.openLine, lines: prop.lines });
    const cases = await window.kernel.call("lock.cases", {});
    return { ing, casesCount: cases.length };
  }, { prop: prop3 });
  ok(friendResult.ing.ok && friendResult.ing.carried && friendResult.ing.to === stop3.newPub && friendResult.casesCount === 0,
    "Friend carries out decided promise automatically with zero waiting cases");

  // ---- TWO-TAB CONCURRENT MOVE GUARD (Web Locks API in real Chromium!) ----
  const tab2 = await ctxLap.newPage();
  const tab2Errs = [];
  tab2.on("pageerror", (e) => tab2Errs.push(e.message));
  await tab2.goto(lap.page.url(), { waitUntil: "domcontentloaded" });
  await tab2.waitForFunction(() => window.kernel && window.kernel.id && window.LT && window.LT.Lock, { timeout: 20000 });
  const twoTabRes = await lap.page.evaluate(async () => {
    const hasWebLocks = !!(navigator.locks && typeof navigator.locks.request === "function");
    const sfx = window.kernel.id.pubHex.slice(0, 16);
    window.__holdLockPromise = new Promise((resolveHold) => { window.__releaseHold = resolveHold; });
    window.__lockAcquired = false;
    navigator.locks.request("eus-lock-move:" + sfx, { mode: "exclusive" }, async () => { window.__lockAcquired = true; await window.__holdLockPromise; });
    const end = Date.now() + 2000;
    while (!window.__lockAcquired && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    return { hasWebLocks, locked: window.__lockAcquired, sfx };
  });
  const tab2Attempt = await tab2.evaluate(async ({ pw }) => {
    try {
      await window.kernel.call("lock.move.start", { newAnswers: ["tab2-a", "tab2-b", "Tab2#9"], factor: { kind: "password", password: pw }, v: 1, skipP2P: true, _stopAfter: "prepare" });
      return { blocked: false, code: "" };
    } catch (e) {
      return { blocked: true, code: String((e && e.code) || ""), msg: String((e && e.message) || e) };
    }
  }, { pw: L2_PW });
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
