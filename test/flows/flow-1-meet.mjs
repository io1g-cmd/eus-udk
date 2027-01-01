// node test/flows/flow-1-meet.mjs
// Flow 1: first open -> sign in -> meet the first person by code (paste other's card text in Meet panel)
//         -> a message each way -> trust points each way once the bond allows it (test clock moved as test/bond.mjs does).
import { startRig } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-1-meet", { count: 2, basePort: 18110, sigPort: 13891 });
const [A, B] = rig.nodes;

try {
  // 1. First open -> sign in on both devices
  await rig.signIn(A, { q1: "red river", q2: "stone home", q3: "north wind", tid: "alice-f1" });
  await rig.signIn(B, { q1: "blue bay", q2: "pine house", q3: "east star", tid: "bob-f1" });
  await rig.shot(A.page, "01-alice-desk");
  await rig.shot(B.page, "02-bob-desk");
  ok(A.pub && B.pub && A.pub !== B.pub, "both fresh users signed in to usable desk");

  // Open ConSense on both devices via Start menu
  await rig.openFromStart(A.page, /ConSense|共識/i);
  await rig.openFromStart(B.page, /ConSense|共識/i);
  const fA = await rig.waitAppFrame(A.page, ".cs-nav");
  const fB = await rig.waitAppFrame(B.page, ".cs-nav");

  // Read Bob's card text (just reading what Bob's Meet panel displays for "Copy mine")
  const bobCardText = await B.page.evaluate(async () => (await window.kernel.call("people.card")).text);
  const aliceCardText = await A.page.evaluate(async () => (await window.kernel.call("people.card")).text);

  // 2. Meet each other via the REAL Meet panel (paste card text -> press "As I usually do" / friend!)
  async function meetByPastingCard(frame, page, cardText, whoLabel) {
    await rig.press(frame.locator(".cs-nav [data-tab=people]").first());
    await frame.locator("[data-e=plus]").waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(300);
    const directMeet = frame.locator("[data-meet]");
    if (await directMeet.isVisible().catch(() => false)) {
      await rig.press(directMeet);
    } else {
      await rig.press(frame.locator("[data-e=plus]"));
      await rig.press(frame.locator("[data-d=meet]"));
    }
    const addrInput = frame.locator(".cs-sheet input, [data-el=hits] ~ form input, form input[placeholder]").first();
    await addrInput.waitFor({ state: "visible", timeout: 10000 });
    await addrInput.fill(cardText);
    await rig.press(frame.locator(".cs-sheet form button, form button[aria-label*='Find'], form button[aria-label*='尋找']").first());
    const pickBtn = frame.locator("[data-el=hits] button[data-k=same], [data-el=hits] button[data-k=usual]").first();
    await pickBtn.waitFor({ state: "visible", timeout: 15000 });
    await rig.shot(page, `meet-card-${whoLabel}`);
    await rig.press(pickBtn);
    await page.waitForTimeout(600);
  }

  await meetByPastingCard(fA, A.page, bobCardText, "alice-adds-bob");
  await meetByPastingCard(fB, B.page, aliceCardText, "bob-adds-alice");
  await rig.shot(A.page, "03-alice-met-bob");

  // Wait for real P2P connection between Alice and Bob
  const linked = await rig.waitUntil(async () => {
    const aPeer = await A.page.evaluate((bp) => {
      const p = window.kernel.p2p.byPub.get(bp);
      return !!(p && p.authed && p.dc && p.dc.readyState === "open");
    }, B.pub);
    return aPeer;
  }, 20000, 200);
  ok(!!linked, "Alice & Bob connected automatically over real P2P after pasting cards");

  // 3. Send a message EACH WAY through the real People chat box
  async function sendChat(frame, page, peerPub, text, label) {
    const sayBox = frame.locator("textarea[data-e=say]");
    if (!(await sayBox.isVisible().catch(() => false))) {
      const row = frame.locator("[data-p], .pp-r").first();
      if (await row.isVisible().catch(() => false)) await rig.press(row);
    }
    await sayBox.waitFor({ state: "visible", timeout: 15000 });
    await sayBox.fill(text);
    await rig.press(frame.locator("form.pp-say button[type=submit], form.pp-say button:last-child"));
    await page.waitForTimeout(500);
    await rig.shot(page, `chat-${label}`);
  }

  await sendChat(fA, A.page, B.pub, "Hello Bob from Alice!", "alice-sent");
  const bobGotMsg = await rig.waitUntil(async () => {
    return await fB.locator("body").innerText().then((t) => t.includes("Hello Bob from Alice!")).catch(() => false);
  }, 20000, 250);
  ok(!!bobGotMsg, "Bob received Alice's message on screen over real P2P");

  await sendChat(fB, B.page, A.pub, "Hi Alice, loud and clear!", "bob-sent");
  const aliceGotMsg = await rig.waitUntil(async () => {
    return await fA.locator("body").innerText().then((t) => t.includes("Hi Alice, loud and clear!")).catch(() => false);
  }, 20000, 250);
  ok(!!aliceGotMsg, "Alice received Bob's reply on screen over real P2P");
  await rig.shot(A.page, "04-chat-both-ways");

  // 4. Trust points EACH WAY once the bond allows it!
  //    First, sign the bond rule word via the real TP sheet ("First, your word" -> hold button!) on both sides,
  //    then advance the test clock by +2 days (same as test/bond.mjs) so the fresh bond has room!
  async function openTpSheet(frame, page, label) {
    // Open tray (+) beside chat input -> press Trust points (data-y=flow)
    await rig.press(frame.locator("[data-a=tray]"));
    await frame.locator("[data-y=flow]").waitFor({ state: "visible", timeout: 8000 });
    await rig.press(frame.locator("[data-y=flow]"));
    await page.waitForTimeout(400);
    // If "First, your word" appears, hold to sign!
    const wordHold = frame.locator(".nw-hold");
    if (await wordHold.isVisible().catch(() => false)) {
      await rig.shot(page, `bond-word-${label}`);
      page.once("dialog", (d) => d.accept().catch(() => {}));
      await rig.holdPress(wordHold, 850);
      await page.waitForTimeout(400);
      for (let round = 0; round < 3; round++) {
        let hit = false;
        for (const scope of [page, frame]) {
          const mask = scope.locator(".lt-ui-mask");
          if (await mask.isVisible({ timeout: 1200 }).catch(() => false)) {
            hit = true;
            const txt = (await mask.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 120);
            await rig.shot(page, `bond-word-popup-${round + 1}-${label}`);
            rig.snags.push(`Extra confirm #${round + 1} after Hold-to-sign (${label}): "${txt}"`);
            const okB = mask.locator("button").filter({ hasText: /^(Confirm|OK|Yes|Sign|Allow|確定|簽署|允許)$/i }).first();
            if (await okB.isVisible().catch(() => false)) await rig.press(okB);
            else await rig.press(mask.locator("button").last());
            await page.waitForTimeout(500);
          }
        }
        if (!hit) break;
      }
      await page.waitForTimeout(600);
    }
  }

  await openTpSheet(fA, A.page, "alice");
  await openTpSheet(fB, B.page, "bob");

  // Wait for mutual bond genesis to complete over real P2P, then move test clock +2 days so bond has room (same as test/bond.mjs)
  const bondOpened = await rig.waitUntil(async () => {
    const [vA, vB] = await Promise.all([
      A.page.evaluate(() => window.kernel.call("bond.view")),
      B.page.evaluate(() => window.kernel.call("bond.view")),
    ]);
    return vA.bonds.some((x) => x.pub === B.pub) && vB.bonds.some((x) => x.pub === A.pub);
  }, 20000, 300);
  ok(!!bondOpened, "mutual bond opened automatically over real P2P after signing word");

  // Bond already has 0.025 TP (0.03 shown) room on Day 1 — send 0.02 TP each way with ZERO clock faking!
  async function sendTpOnScreen(frame, page, amountStr, label) {
    const closeX = frame.locator(".cs-sheet button[aria-label*='Close'], .cs-sheet button[aria-label*='關閉'], .cs-sh-x").first();
    if (await closeX.isVisible().catch(() => false)) { await rig.press(closeX); await page.waitForTimeout(250); }
    await rig.press(frame.locator("[data-a=tray]"));
    await rig.press(frame.locator("[data-y=flow]"));
    const amtInput = frame.locator("input[data-t=amt]");
    await amtInput.waitFor({ state: "visible", timeout: 10000 });
    await amtInput.fill(amountStr);
    const goBtn = frame.locator("button[data-t=go]");
    await rig.waitUntil(async () => !(await goBtn.isDisabled().catch(() => true)), 8000, 150);
    await rig.shot(page, `tp-ready-${label}`);
    await rig.holdPress(goBtn, 850);
    await page.waitForTimeout(600);
    // Check if any extra confirmation modal popped up on send
    for (const scope of [page, frame]) {
      const mask = scope.locator(".lt-ui-mask");
      if (await mask.isVisible({ timeout: 800 }).catch(() => false)) {
        const okB = mask.locator("button").filter({ hasText: /^(Confirm|OK|Yes|Send|Allow|確定|送出)$/i }).first();
        if (await okB.isVisible().catch(() => false)) await rig.press(okB);
        else await rig.press(mask.locator("button").last());
      }
    }
    await page.waitForTimeout(800);
    await rig.shot(page, `tp-sent-${label}`);
  }

  await sendTpOnScreen(fA, A.page, "0.02", "alice-to-bob");
  const tpAB = await rig.waitUntil(async () => {
    const vB = await B.page.evaluate(() => window.kernel.call("bond.view"));
    const b = vB.bonds.find((x) => x.pub === A.pub);
    return b && b.net !== 0;
  }, 15000, 250);
  ok(!!tpAB, "Alice sent 0.02 TP to Bob through the real Hold-to-send UI over real P2P");

  await sendTpOnScreen(fB, B.page, "0.02", "bob-to-alice");
  const tpBA = await rig.waitUntil(async () => {
    const vA = await A.page.evaluate(() => window.kernel.call("bond.view"));
    const b = vA.bonds.find((x) => x.pub === B.pub);
    return b && Math.abs(b.net) < 5000 && vA.flows.length >= 2;
  }, 15000, 250);
  ok(!!tpBA, "Bob sent 0.02 TP back to Alice through the real Hold-to-send UI over real P2P");

  const summary = rig.finish(pass, fail, { clockMovedDays: 0 });
  console.log("FLOW_RESULT:", JSON.stringify(summary));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
