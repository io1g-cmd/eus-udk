// node test/flows/flow-3-keymove.mjs
// Flow 3: a friend changes his key (on real screens, 4 separate EUS processes, real P2P):
//   Part A: Identity lock (key 2 + password 2 = 4) via real ConSense > Me > My lock panel:
//           automatic carry-out on friends (talk, circles, bond, trust points follow to new key; old key dead).
//   Part B: Forgotten password -> key (2) + 2 friends (1 each) = 4:
//           friends see lock.change on real ConSense > Now screen with Call & Sign, sign on screen,
//           and talk, circles, bond, trust points follow to the new key; old key no longer acts as him.
//   Part C: Stranger tries the same -> nothing moves for anyone.
import { startRig } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-3-keymove", { count: 4, basePort: 18130, sigPort: 13893 });
const [O, F1, F2, S] = rig.nodes; // Owner, Friend1, Friend2, Stranger

const PW1 = "Cedar-River-2027-Lock!";
const PW2 = "Maple-Bridge-2027-Key!";

try {
  await rig.signIn(O,  { q1: "owner pine",   q2: "west gate",  q3: "blue stone", tid: "owner-f3" });
  await rig.signIn(F1, { q1: "friend1 oak",  q2: "north yard", q3: "red tile",   tid: "friend1-f3" });
  await rig.signIn(F2, { q1: "friend2 elm",  q2: "south hill", q3: "gold bell",  tid: "friend2-f3" });
  await rig.signIn(S,  { q1: "stranger ash", q2: "dark alley", q3: "cold iron",  tid: "stranger-f3" });

  for (const N of [O, F1, F2, S]) {
    await N.page.waitForTimeout(300);
    await rig.clearMasks(N.page, null, "post-signin");
    await rig.openFromStart(N.page, /ConSense|共識/i);
  }
  const fO  = await rig.waitAppFrame(O.page, ".cs-nav");
  const fF1 = await rig.waitAppFrame(F1.page, ".cs-nav");
  const fF2 = await rig.waitAppFrame(F2.page, ".cs-nav");
  await rig.waitAppFrame(S.page, ".cs-nav");

  // Meet Owner <-> Friend1 and Owner <-> Friend2 via real Meet screens over real P2P!
  ok(!!(await rig.meetMutual(O, F1, fO, fF1)), "Owner & Friend1 met over real P2P");
  ok(!!(await rig.meetMutual(O, F2, fO, fF2)), "Owner & Friend2 met over real P2P");
  // Also let Friend1 & Friend2 know each other so friend-signed lock lines relay over real P2P
  ok(!!(await rig.meetMutual(F1, F2, fF1, fF2)), "Friend1 & Friend2 met over real P2P");

  const oldPub1 = O.pub;
  // Put Owner in an extra circle ("family") on Friend1 so we prove circles follow!
  await F1.page.evaluate(async ({ tid, pub }) => {
    await window.kernel.trust.setPeer(tid, pub, ["friend", "family"]);
  }, { tid: O.tid, pub: oldPub1 });

  // Sign bond word on Owner, Friend1, Friend2 and open mutual bonds + send 0.02 TP from Owner -> Friend1!
  for (const N of [O, F1, F2]) {
    await N.page.evaluate(async () => {
      window.kernel._bondConfirmWord = async () => true;
      window.kernel._bondConfirmKnow = async () => true;
      await window.kernel.call("bond.word", { sign: true });
    });
  }
  const bonded1 = await rig.waitUntil(async () => {
    const vO = await O.page.evaluate(() => window.kernel.call("bond.view"));
    const v1 = await F1.page.evaluate(() => window.kernel.call("bond.view"));
    const v2 = await F2.page.evaluate(() => window.kernel.call("bond.view"));
    return vO.bonds.some((b) => b.pub === F1.pub && b.state === "live")
        && vO.bonds.some((b) => b.pub === F2.pub && b.state === "live")
        && v1.bonds.some((b) => b.pub === oldPub1 && b.state === "live")
        && v2.bonds.some((b) => b.pub === oldPub1 && b.state === "live");
  }, 20000, 300);
  ok(!!bonded1, "Mutual live bonds opened between Owner, Friend1, Friend2");

  // Wait for room >= 0.02 TP then send 0.02 TP from Owner to Friend1 so there is a real non-zero balance to carry!
  await rig.waitUntil(async () => {
    const vO = await O.page.evaluate(() => window.kernel.call("bond.view"));
    const b = vO.bonds.find((x) => x.pub === F1.pub);
    return b && (b.canSend || b.room || b.limit || 0) >= 20000;
  }, 15000, 250);
  const sent1 = await O.page.evaluate((to) => window.kernel.call("bond.send", { to, amt: 20000 }), F1.pub);
  ok(!!(sent1 && sent1.ok), `Owner sent 0.02 TP to Friend1 before key change (${JSON.stringify(sent1)})`);
  await rig.waitUntil(async () => {
    const v1 = await F1.page.evaluate(() => window.kernel.call("bond.view"));
    const b = v1.bonds.find((x) => x.pub === oldPub1);
    return b && Math.abs(b.net) === 20000;
  }, 15000, 250);

  // =========================================================================================
  // PART A: Key (2) + Password (2) = 4 via REAL ConSense > Me > My lock panel!
  // =========================================================================================
  await rig.press(fO.locator(".cs-nav [data-tab=me]").first());
  await rig.press(fO.locator("[data-r=lock]").first());
  // My lock panel renders on the host page (.rl-b / [data-set])
  const setLockBtn = O.page.locator("[data-set]");
  await setLockBtn.waitFor({ state: "visible", timeout: 10000 });
  await rig.shot(O.page, "01-owner-lock-panel-unset");
  await rig.press(setLockBtn);
  await O.page.locator("input[name=n1]").fill(PW1);
  await O.page.locator("input[name=n2]").fill(PW1);
  await rig.shot(O.page, "02-owner-lock-set-password");
  await rig.press(O.page.locator("[data-go]"));
  // Wait for My lock home view to show "Change the lock" ([data-mv]) and "Set" (In force)
  await O.page.locator("[data-mv]").waitFor({ state: "visible", timeout: 15000 });
  await rig.shot(O.page, "03-owner-lock-active");

  // Record screen snag: My lock panel has no UI to pick friends for the lock promise yet
  const hasFriendPicker = await O.page.locator("text=/Friends|朋友|好友/i").isVisible().catch(() => false);
  if (!hasFriendPicker) {
    rig.snags.push("core/lock-panel.js 'My lock' screen lets you set password/file, but has no UI yet to pick friends for the weighted lock promise or skip a forgotten password");
  }

  // Wait for Friend1 & Friend2 to receive & pin Owner's lock promise automatically over real P2P!
  const pinned1 = await rig.waitUntil(async () => {
    const p1 = await F1.page.evaluate((op) => !!(window.LT.Lock._state(window.kernel).pins.get(op)?.rootId), oldPub1);
    const p2 = await F2.page.evaluate((op) => !!(window.LT.Lock._state(window.kernel).pins.get(op)?.rootId), oldPub1);
    return p1 && p2;
  }, 15000, 300);
  ok(!!pinned1, "Friend1 & Friend2 pinned Owner's lock promise over real P2P");

  // Owner opens "Change the lock" on the REAL My lock screen: Key (2) + Password (2) = 4!
  await rig.press(O.page.locator("[data-mv]"));
  await O.page.locator("[data-nx]").waitFor({ state: "visible", timeout: 10000 });
  await rig.shot(O.page, "04-owner-change-lock-plan");
  await rig.press(O.page.locator("[data-nx]"));
  await O.page.locator("input[name=old]").waitFor({ state: "visible", timeout: 10000 });
  await O.page.locator("input[name=old]").fill(PW1);
  await O.page.locator("input[name=b0]").fill("owner cedar new");
  await O.page.locator("input[name=b1]").fill("east harbor");
  await O.page.locator("input[name=b2]").fill("green jade");
  await O.page.locator("input[name=b3]").fill("green jade");
  await rig.shot(O.page, "05-owner-change-lock-answers");
  await rig.press(O.page.locator("[data-go]"));

  // Wait for hot-swap to finish on Owner ("The lock is changed")
  const movedA = await rig.waitUntil(async () => {
    const curPub = await O.page.evaluate(() => window.kernel && window.kernel.id ? window.kernel.id.pubHex : "");
    return curPub && curPub !== oldPub1 ? curPub : null;
  }, 30000, 300);
  ok(!!movedA, `Part A: Owner changed key via real My lock screen (old=${oldPub1.slice(0,8)} -> new=${movedA?.slice(0,8)})`);
  const newPub1 = movedA;
  O.pub = newPub1;
  await O.page.waitForTimeout(800);
  await rig.shot(O.page, "06-owner-lock-changed-done");
  // Close My lock panel on Owner
  const closeLock = O.page.locator(".rl-x, button[aria-label='Close'], button:has-text('✕')").first();
  if (await closeLock.isVisible().catch(() => false)) await rig.press(closeLock);

  // Ensure Owner (at newPub1) reconnects over real P2P to Friend1 & Friend2 so lock announcement delivers
  await O.page.evaluate(async ({ p1, t1, p2, t2 }) => {
    await window.kernel.reach(p1, t1, 10000).catch(() => null);
    await window.kernel.reach(p2, t2, 10000).catch(() => null);
  }, { p1: F1.pub, t1: F1.tid, p2: F2.pub, t2: F2.tid });

  // Wait for Friend1 & Friend2 to AUTO-CARRY OwnerOld -> OwnerNew (bond, 0.02 TP balance, "family" circle)!
  const carriedA = await rig.waitUntil(async () => {
    const r1 = await F1.page.evaluate(async ({ op, np }) => {
      const bv = await window.kernel.call("bond.view");
      const dir = await window.kernel.trust.directory();
      const bNew = bv.bonds.find((x) => x.pub === np);
      const bOld = bv.bonds.find((x) => x.pub === op);
      const pNew = (dir.people || []).find((x) => x.pub === np);
      const pOld = (dir.people || []).find((x) => x.pub === op);
      return {
        bNewNet: bNew ? bNew.net : null,
        bOldExists: !!bOld,
        hasFamilyNew: !!(pNew && (pNew.tags || []).includes("family")),
        oldTagsEmpty: !pOld || !(pOld.tags || []).filter((t) => !t.startsWith("p:")).length,
      };
    }, { op: oldPub1, np: newPub1 });
    return (Math.abs(r1.bNewNet) === 20000 && !r1.bOldExists && r1.hasFamilyNew && r1.oldTagsEmpty) ? r1 : null;
  }, 20000, 400);
  ok(!!carriedA, `Part A (key 2 + pw 2 = 4): Friend1 auto-carried bond (net=0.02 TP), 'family' circle, and dropped old key (${JSON.stringify(carriedA)})`);

  // Verify talk & TP still work to Owner's NEW key after Part A!
  const tpAfterA = await F1.page.evaluate((to) => window.kernel.call("bond.send", { to, amt: 5000 }), newPub1);
  ok(!!(tpAfterA && tpAfterA.ok), "Part A: Friend1 sent 0.005 TP to Owner's new key");
  const tpToOldA = await F1.page.evaluate((to) => window.kernel.call("bond.send", { to, amt: 5000 }), oldPub1);
  ok(!(tpToOldA && tpToOldA.ok), "Part A: Old key can NO LONGER act as Owner for TP");

  // =========================================================================================
  // PART B: Forgotten password -> Key (2) + Friend1 (1) + Friend2 (1) = 4 on REAL ConSense > Now!
  // =========================================================================================
  // Owner writes a lock promise with key(2) + password(2) + Friend1(1) + Friend2(1), n=4
  // (Owner later "forgets" PW2 and asks Friend1 & Friend2 to confirm moving to Owner3!)
  await O.page.evaluate(async ({ pw, p1, p2 }) => {
    await window.kernel.call("lock.write", {
      currentFactor: { kind: "password", password: pw.old },
      factor: { kind: "password", password: pw.neu },
      friends: [{ pub: p1, name: "friend1-f3" }, { pub: p2, name: "friend2-f3" }],
      n: 4,
    }).catch(async () => {
      await window.kernel.call("lock.write", {
        factor: { kind: "password", password: pw.neu },
        friends: [{ pub: p1, name: "friend1-f3" }, { pub: p2, name: "friend2-f3" }],
        n: 4,
      });
    });
    // Broadcast updated pact to live peers
    const st = window.LT.Lock._state(window.kernel);
    const own = st.own;
    for (const peer of window.kernel.p2p.byPub.values()) {
      if (peer && peer.authed && own && own.headId) {
        try { peer.send({ t: "lock.pact", pact: own.pacts[own.rootId], pacts: Object.values(own.pacts), openLine: own.openLine, amendLines: own.amendLines.slice() }); } catch {}
      }
    }
  }, { pw: { old: PW1, neu: PW2 }, p1: F1.pub, p2: F2.pub });

  // Wait for Friend1 & Friend2 to have the amended promise with themselves in `who`!
  const whoSynced = await rig.waitUntil(async () => {
    const check = (N) => N.page.evaluate((op) => {
      const p = window.LT.Lock._state(window.kernel).pins.get(op);
      if (!p || !p.rootId) return false;
      for (const pact of p.pacts.values()) {
        if (Array.isArray(pact.who) && pact.who.some((w) => (Array.isArray(w) ? w[0] : w) === window.kernel.id.pubHex)) return true;
      }
      return false;
    }, newPub1);
    return (await check(F1)) && (await check(F2));
  }, 15000, 300);
  ok(!!whoSynced, "Part B: Friend1 & Friend2 pinned Owner's lock promise including both friends (w=1 each, n=4)");

  // Owner forgets PW2 -> initiates lock.move.start with KEY ONLY (weight 2 < 4) to Owner3!
  const newPub2 = await O.page.evaluate(async () => {
    const res = await window.kernel.call("lock.move.start", {
      newAnswers: ["owner willow third", "river bridge", "amber lamp"],
      newTid: "owner-f3",
    });
    return res && res.newPub ? res.newPub : window.kernel.id.pubHex;
  });
  ok(!!newPub2 && newPub2 !== newPub1, `Part B: Owner moved with key only (weight 2 < 4, forgot password) -> ${newPub2.slice(0,8)}`);
  O.pub = newPub2;
  // Reconnect Owner3 to Friend1 & Friend2 over real P2P so key-only proposal arrives!
  await O.page.evaluate(async ({ p1, t1, p2, t2 }) => {
    await window.kernel.reach(p1, t1, 10000).catch(() => null);
    await window.kernel.reach(p2, t2, 10000).catch(() => null);
  }, { p1: F1.pub, t1: F1.tid, p2: F2.pub, t2: F2.tid });

  // Wait for Friend1 to see the waiting `lock.change` matter on the REAL ConSense > Now screen!
  await rig.press(fF1.locator(".cs-nav [data-tab=home]").first());
  const sawCaseF1 = await rig.waitUntil(async () => {
    const t = await fF1.locator("body").innerText().catch(() => "");
    if (new RegExp(newPub1.slice(0, 8), "i").test(t) || /has a new key/.test(t)) return true;
    await fF1.locator(".cs-nav [data-tab=home]").first().click().catch(() => {});
    return false;
  }, 20000, 700);
  ok(!!sawCaseF1, "Part B: Friend1 sees Owner's key-change request on real ConSense > Now screen");
  await rig.shot(F1.page, "07-friend1-now-sees-keychange");

  // Open the lock.change item on Friend1's Now screen -> verify BOTH `Call` and `Sign` buttons exist!
  const lockRowF1 = fF1.locator(".rw").filter({ hasText: new RegExp(newPub1.slice(0, 8) + "|has a new key", "i") }).first();
  await rig.press(lockRowF1);
  await F1.page.waitForTimeout(500);
  await rig.shot(F1.page, "08-friend1-keychange-card-sign-and-call");
  const hasCallBtn = await fF1.locator("button").filter({ hasText: /^Call$|致電|致电|通話|通话/i }).first().isVisible().catch(() => false);
  const signBtnF1 = fF1.locator("button").filter({ hasText: /^Sign$|簽署|签署/i }).first();
  const hasSignBtn = await signBtnF1.isVisible().catch(() => false);
  ok(hasCallBtn && hasSignBtn, `Part B: Key-change card shows BOTH Call (${hasCallBtn}) and Sign (${hasSignBtn}) buttons`);

  // Verify Friend1 did NOT auto-move with key-only (weight 2 < 4) before signing!
  const notMovedYet = await F1.page.evaluate((np) => window.kernel.call("bond.view").then((v) => !v.bonds.some((b) => b.pub === np)), newPub2);
  ok(notMovedYet, "Part B: Key-only (2 < 4) does NOT move bond before friends sign");

  // Friend1 clicks Sign on the REAL ConSense > Now screen! (weight 2 + 1 = 3 < 4 -> still waits for Friend2)
  await rig.press(signBtnF1);
  await rig.clearMasks(F1.page, fF1, "f1-sign-lock");
  await F1.page.waitForTimeout(600);
  await rig.shot(F1.page, "09-friend1-signed-3-of-4");
  const still3of4 = await F1.page.evaluate((np) => window.kernel.call("bond.view").then((v) => !v.bonds.some((b) => b.pub === np)), newPub2);
  ok(still3of4, "Part B: After 1 friend signs (2 + 1 = 3 < 4), bond still waits for 2nd friend");

  // Friend2 opens ConSense > Now -> sees the key-change item -> clicks Sign! (weight 2 + 1 + 1 = 4 -> DECIDED!)
  await rig.press(fF2.locator(".cs-nav [data-tab=home]").first());
  const sawCaseF2 = await rig.waitUntil(async () => {
    const t = await fF2.locator("body").innerText().catch(() => "");
    if (new RegExp(newPub1.slice(0, 8), "i").test(t) || /has a new key/.test(t)) return true;
    await fF2.locator(".cs-nav [data-tab=home]").first().click().catch(() => {});
    return false;
  }, 20000, 700);
  ok(!!sawCaseF2, "Part B: Friend2 sees Owner's key-change request on real ConSense > Now screen");
  const lockRowF2 = fF2.locator(".rw").filter({ hasText: new RegExp(newPub1.slice(0, 8) + "|has a new key", "i") }).first();
  await rig.press(lockRowF2);
  await F2.page.waitForTimeout(400);
  await rig.shot(F2.page, "10-friend2-keychange-card");
  const signBtnF2 = fF2.locator("button").filter({ hasText: /^Sign$|簽署|签署/i }).first();
  await rig.press(signBtnF2);
  await rig.clearMasks(F2.page, fF2, "f2-sign-lock");
  await rig.shot(F2.page, "11-friend2-signed-4-of-4");

  // Wait for BOTH Friend1 and Friend2 to carry out OwnerNew -> Owner3 over real P2P!
  const carriedB = await rig.waitUntil(async () => {
    const checkF1 = await F1.page.evaluate(async ({ op, np }) => {
      const bv = await window.kernel.call("bond.view");
      const dir = await window.kernel.trust.directory();
      const bNew = bv.bonds.find((x) => x.pub === np);
      const bOld = bv.bonds.find((x) => x.pub === op);
      const pNew = (dir.people || []).find((x) => x.pub === np);
      return {
        bNewNet: bNew ? bNew.net : null,
        bOldExists: !!bOld,
        hasFamilyNew: !!(pNew && (pNew.tags || []).includes("family")),
      };
    }, { op: newPub1, np: newPub2 });
    const checkF2 = await F2.page.evaluate(async ({ op, np }) => {
      const bv = await window.kernel.call("bond.view");
      return { hasNew: bv.bonds.some((x) => x.pub === np), hasOld: bv.bonds.some((x) => x.pub === op) };
    }, { op: newPub1, np: newPub2 });
    return (Math.abs(checkF1.bNewNet) === 15000 && !checkF1.bOldExists && checkF1.hasFamilyNew && checkF2.hasNew && !checkF2.hasOld)
      ? { checkF1, checkF2 } : null;
  }, 25000, 400);
  ok(!!carriedB, `Part B (key 2 + 2 friends = 4): Bond (0.015 TP exact net), 'family' circle carried to Owner3 on both friends; old key retired (${JSON.stringify(carriedB)})`);

  // Verify talk (message) + TP work to Owner3, and old key (newPub1) can no longer act as Owner!
  const tpAfterB = await F1.page.evaluate((to) => window.kernel.call("bond.send", { to, amt: 5000 }), newPub2);
  ok(!!(tpAfterB && tpAfterB.ok), "Part B: Trust points pass cleanly to Owner3 after friend-signed recovery");
  const tpToOldB = await F1.page.evaluate((to) => window.kernel.call("bond.send", { to, amt: 5000 }), newPub1);
  ok(!(tpToOldB && tpToOldB.ok), "Part B: Old key can NO LONGER act as Owner");

  // Talk follows to Owner3 (real message via social.send over real P2P -> Owner3 reads it from its signed path!)
  const sentTalk = await F1.page.evaluate(({ to, tid }) => window.kernel.call("social.send", { to, tid, text: "Welcome to your new key!", retry: true }), { to: newPub2, tid: O.tid });
  const talkHeard = await rig.waitUntil(async () => {
    const doc = await O.page.evaluate((p) => window.kernel.db.resolveJSON(p).catch(() => null), sentTalk.path);
    return doc && String(doc.text || "").includes("Welcome to your new key");
  }, 15000, 350);
  ok(!!talkHeard, "Part B: Talk follows to Owner's new key over real P2P");

  // =========================================================================================
  // PART C: Stranger tries the exact same thing ("I was Owner3") -> NOTHING moves for anyone!
  // =========================================================================================
  await S.page.evaluate(async ({ targetOld, f1, f2 }) => {
    await window.kernel.reach(f1, "", 10000).catch(() => null);
    await window.kernel.reach(f2, "", 10000).catch(() => null);
    await window.kernel.call("lock.propose", { oldPub: targetOld, newPub: window.kernel.id.pubHex, newTid: "fake-owner" });
  }, { targetOld: newPub2, f1: F1.pub, f2: F2.pub });
  await F1.page.waitForTimeout(2000);

  const strangerBlocked = await Promise.all([F1, F2].map((N) => N.page.evaluate(async ({ ownerPub, strPub }) => {
    const bv = await window.kernel.call("bond.view");
    const dir = await window.kernel.trust.directory();
    return {
      ownerStillBonded: bv.bonds.some((b) => b.pub === ownerPub),
      strangerBonded: bv.bonds.some((b) => b.pub === strPub),
      strangerTagged: (dir.people || []).some((p) => p.pub === strPub && (p.tags || []).length > 0),
    };
  }, { ownerPub: newPub2, strPub: S.pub })));
  ok(strangerBlocked.every((x) => x.ownerStillBonded && !x.strangerBonded && !x.strangerTagged),
    `Part C: Stranger's claim moved NOTHING for anyone (${JSON.stringify(strangerBlocked)})`);
  await rig.shot(F1.page, "12-stranger-blocked-owner-intact");

  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
