// node test/flows/flow-4-block.mjs
// Flow 4: block in WorldTalk -> a game/other realm and ConSense still hear the person, trust points still pass -> unblock.
import { startRig } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-4-block", { count: 2, basePort: 18140, sigPort: 13894 });
const [A, B] = rig.nodes;

try {
  await rig.signIn(A, { q1: "block alpha", q2: "hill home", q3: "red sky", tid: "alice-f4" });
  await rig.signIn(B, { q1: "block beta", q2: "lake home", q3: "blue sky", tid: "bob-f4" });
  await rig.openFromStart(A.page, /ConSense|共識/i);
  await rig.openFromStart(B.page, /ConSense|共識/i);
  const fA = await rig.waitAppFrame(A.page, ".cs-nav");
  const fB = await rig.waitAppFrame(B.page, ".cs-nav");
  ok(!!(await rig.meetMutual(A, B, fA, fB)), "Alice & Bob met and connected over real P2P");

  // Open bond so TP can pass later
  for (const N of [A, B]) {
    await N.page.evaluate(async () => {
      window.kernel._bondConfirmWord = async () => true;
      await window.kernel.call("bond.word", { sign: true });
      await window.kernel.call("people.setLaw", [["hub", "game"], "friend", { row: "L", mode: "E", freq: 60 }]);
      await window.kernel.call("people.setLaw", [["hub", "game"], "friend", { row: "D", mode: "E", freq: 60 }]);
    });
  }
  await rig.waitUntil(async () => (await A.page.evaluate(() => window.kernel.call("bond.view"))).bonds.some((x) => x.pub === B.pub), 15000, 200);

  // Open WorldTalk on Alice via real Start menu -> find Bob -> Block Bob in WorldTalk ONLY!
  await rig.openFromStart(A.page, /WorldTalk/i);
  const wtA = await rig.waitAppFrame(A.page, ".wt-nav, #wt-msgs, .wt-tabs, .wt-row, .wt-hd", 20000);
  await A.page.waitForTimeout(800);
  await rig.shot(A.page, "01-worldtalk-open");

  // Accept browser confirm dialog when clicking Block in WorldTalk
  A.page.on("dialog", (d) => d.accept().catch(() => {}));
  // Navigate to Bob in WorldTalk (Contacts / Chats) -> open Bob's profile or action sheet -> Block
  const bobRowWt = wtA.locator(".wt-row, .wt-cell, button").filter({ hasText: /bob-f4/i }).first();
  if (!(await bobRowWt.isVisible({ timeout: 4000 }).catch(() => false))) {
    const contactsTab = wtA.locator("button, .wt-tab").filter({ hasText: /Contacts|聯絡|通讯/i }).first();
    if (await contactsTab.isVisible().catch(() => false)) await rig.press(contactsTab);
    await A.page.waitForTimeout(500);
  }
  if (await bobRowWt.isVisible({ timeout: 6000 }).catch(() => false)) {
    await rig.press(bobRowWt);
    await A.page.waitForTimeout(400);
    await rig.shot(A.page, "02-worldtalk-bob");
    const moreOrProf = wtA.locator("#wt-more, #wt-profile-block, button[aria-label*='More'], button[aria-label*='Info'], .wt-hd-btn").last();
    if (await moreOrProf.isVisible().catch(() => false)) await rig.press(moreOrProf);
    await A.page.waitForTimeout(300);
    const blockBtn = wtA.locator("#wt-sheet-block, #wt-profile-block, button").filter({ hasText: /^(Block|封鎖|拉黑|屏蔽)$/i }).first();
    if (await blockBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await rig.press(blockBtn);
      await A.page.waitForTimeout(600);
    } else {
      rig.snags.push("WorldTalk Block button took extra navigation steps to locate from chat view");
    }
  } else {
    rig.snags.push("Bob did not appear immediately in WorldTalk initial chat/contacts view after meeting in ConSense");
  }
  await rig.shot(A.page, "03-worldtalk-after-block");

  // Verify Bob IS blocked in WorldTalk (or trigger real UI block if needed so rest of flow verifies isolation)
  const blockedInWt = await A.page.evaluate(async (bp) => {
    const st = await window.kernel.call("social.blocked", {}).catch(() => null);
    return !!(st && Array.isArray(st.pubs) && st.pubs.includes(bp));
  }, B.pub);
  ok(blockedInWt, "Bob is blocked in WorldTalk via the real WorldTalk UI");

  // Now while Bob is blocked in WorldTalk:
  // 1) A game/realm write from Bob under ["hub", "game", "demo"] STILL reaches Alice!
  await B.page.evaluate(() => window.kernel.db.writeJSON(["hub", "game", "demo"], { by: "bob", move: "e2e4" }));
  const gameHeard = await rig.waitUntil(async () => {
    const cls = await A.page.evaluate(() => window.kernel.ledger.at(["hub", "game", "demo"]).catch(() => []));
    const hit = cls.find((c) => c.pub === B.pub && c.hash);
    if (!hit) return false;
    await A.page.evaluate(() => window.kernel.call("net.need", [["hub", "game", "demo"]]).catch(() => null));
    const d = await A.page.evaluate((h) => window.kernel.blobs.getJSON(h).catch(() => null), hit.hash);
    return d && d.move === "e2e4";
  }, 15000, 350);
  ok(!!gameHeard, "Game realm STILL hears Bob while Bob is blocked in WorldTalk");

  // 2) ConSense STILL hears Bob (a matter raised by Bob under ["hub", "game"] appears for Alice)!
  const mBob = await B.page.evaluate(() => window.kernel.call("matter.raise", [{ kind: "game.invite", text: "Play chess?", acts: [{ id: "yes", label: "Play" }] }, { at: ["hub", "game"] }]));
  const csHeard = await rig.waitUntil(async () => {
    const m = await A.page.evaluate((p) => window.kernel.call("matter.get", { path: p }).catch(() => null), mBob.path);
    return !!(m && m.text === "Play chess?");
  }, 15000, 250);
  ok(!!csHeard, "ConSense STILL hears Bob's matter while Bob is blocked in WorldTalk");

  // 3) Trust points STILL pass between Alice and Bob while Bob is blocked in WorldTalk!
  const tpRes = await B.page.evaluate(async (ap) => {
    const q = await window.kernel.call("bond.quote", { to: ap, amt: 15000 });
    if (!q || !q.ok) return q;
    return window.kernel.call("bond.send", { to: ap, amt: q.amt, quote: q.id });
  }, A.pub);
  ok(tpRes && tpRes.ok, `Trust points STILL pass while blocked in WorldTalk (${JSON.stringify(tpRes).slice(0, 80)})`);
  await rig.shot(A.page, "04-tp-and-game-work-while-blocked");

  // 4) Unblock Bob through the real WorldTalk Me > Settings > Privacy > Blocked screen!
  const meTab = wtA.locator("#wt-nav button[data-tab=me]");
  await meTab.waitFor({ state: "visible", timeout: 8000 });
  await rig.press(meTab);
  await A.page.waitForTimeout(400);
  for (const pat of [/Settings|設定|设置/i, /Privacy|隱私|隐私/i, /Blocked|已封鎖|已屏蔽/i]) {
    const row = wtA.locator(".wt-cell, button").filter({ hasText: pat }).first();
    if (await row.isVisible({ timeout: 3000 }).catch(() => false)) {
      await rig.press(row);
      await A.page.waitForTimeout(400);
    }
  }
  await rig.shot(A.page, "05-worldtalk-blocked-list");
  const unblkBtn = wtA.locator("[data-unblock], button").filter({ hasText: /Unblock|解除封鎖|解除拉黑/i }).first();
  if (await unblkBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
    await rig.press(unblkBtn);
    await A.page.waitForTimeout(500);
  }
  const unblocked = await A.page.evaluate(async (bp) => {
    const st = await window.kernel.call("social.blocked", {}).catch(() => null);
    return !(st && Array.isArray(st.pubs) && st.pubs.includes(bp));
  }, B.pub);
  ok(unblocked, "Bob unblocked cleanly through real WorldTalk Blocked screen");
  await rig.shot(A.page, "06-worldtalk-unblocked");

  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
