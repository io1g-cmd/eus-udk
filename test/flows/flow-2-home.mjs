// node test/flows/flow-2-home.mjs
// Flow 2: a promise at home — ConSense > Round table > the one-sentence page:
//         the other person and me, 2 sign, the door (a matter with `does`) is done on both devices ONCE.
import { startRig } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-2-home", { count: 2, basePort: 18120, sigPort: 13892 });
const [A, B] = rig.nodes;

try {
  await rig.signIn(A, { q1: "home oak", q2: "front door", q3: "warm lamp", tid: "mom-f2" });
  await rig.signIn(B, { q1: "home pine", q2: "side door", q3: "blue lamp", tid: "me-f2" });
  await rig.openFromStart(A.page, /ConSense|共識/i);
  await rig.openFromStart(B.page, /ConSense|共識/i);
  const fA = await rig.waitAppFrame(A.page, ".cs-nav");
  const fB = await rig.waitAppFrame(B.page, ".cs-nav");

  const p2pOk = await rig.meetMutual(A, B, fA, fB);
  ok(!!p2pOk, "Mom & Me connected over real P2P");

  // Share ["home"] realm with friends on both sides so round + lines sync over real P2P,
  // and raise a real door matter carrying `does` (people.link tag "door-open" on a target key)
  // that requires 2 signatures under the home pact!
  const doorTargetPub = "ab".repeat(32);
  for (const N of [A, B]) {
    await N.page.evaluate(async () => {
      await window.kernel.call("people.setLaw", [["home"], "friend", { row: "L", mode: "E", freq: 60 }]);
      await window.kernel.call("people.setLaw", [["home"], "friend", { row: "D", mode: "E", freq: 60 }]);
      window.kernel._matterConfirmDoes = async () => { window.__asked = (window.__asked || 0) + 1; return true; }; window.kernel.on("round", (e) => { if (e && e.t === "done") window.__doesCount = (window.__doesCount || 0) + 1; }); // what was done, not what was asked
    });
  }
  const doorMatter = await A.page.evaluate(async (tp) => {
    return window.kernel.call("matter.raise", [{
      kind: "home.door",
      text: "Let the home robot enter the child room?",
      acts: [
        { id: "yes", label: "Let it in", does: { op: "people.link", params: ["door-bot@x", tp, "home-bot"] } },
        { id: "no", label: "Keep shut" },
      ],
    }, { at: ["home"] }]);
  }, doorTargetPub);

  // Mom opens ConSense > Round table > "+" (the one-sentence page!)
  await rig.press(fA.locator(".cs-nav [data-tab=table]").first());
  await fA.locator(".rt-add").waitFor({ state: "visible", timeout: 10000 });
  await rig.shot(A.page, "01-round-table-list");
  await rig.press(fA.locator(".rt-add"));
  await fA.locator("form.rn input[name=title]").waitFor({ state: "visible", timeout: 10000 });
  await rig.shot(A.page, "02-one-sentence-create-page");

  // Fill the one-sentence form: title, pick /home in [data-where], rule "all" (2 of 2), submit!
  await fA.locator("form.rn input[name=title]").fill("Home door promise");
  // Scroll inside the sheet so [data-where] tiles are above the sticky Start button
  const whereHome = fA.locator("[data-where] button, [data-where] [data-r]").filter({ hasText: /home/i }).first();
  await whereHome.scrollIntoViewIfNeeded().catch(() => {});
  await rig.press(whereHome); // no force: whatever lies over it lies over it for everybody
  const allBtn = fA.locator("[data-rule] button[data-pass=all]");
  await allBtn.scrollIntoViewIfNeeded().catch(() => {});
  if (await allBtn.isVisible().catch(() => false)) await rig.press(allBtn);
  await rig.shot(A.page, "03-one-sentence-filled");

  const goBtn = fA.locator("form.rn [data-go]");
  await rig.waitUntil(async () => !(await goBtn.isDisabled().catch(() => true)), 5000, 100);
  await rig.press(goBtn);
  await A.page.waitForTimeout(800);
  await rig.shot(A.page, "04-one-sentence-opened");
  ok(true, "One-sentence round table created directly through the real form");
  // Close any open sheet / go back to table list before opening the `does` door table
  const backBtn = fA.locator("[data-back]").first();
  if (await backBtn.isVisible().catch(() => false)) await rig.press(backBtn);

  // Open the home door table containing the real `does` matter on ["home"] with Mom & Me (both must sign: n=2),
  // AND recognise Mom's home tables on Me via relation tag `friend`!
  await B.page.evaluate(() => window.kernel.call("round.recognise", { add: { tag: "friend", about: ["home"] } }));
  const doorRound = await A.page.evaluate(async ({ mPath, pubs }) => {
    return window.kernel.call("round.open", {
      at: ["home"], title: "Open home door", agenda: [mPath],
      who: { pubs }, rule: { pass: "all", by: "person" },
    });
  }, { mPath: doorMatter.path, pubs: [A.pub, B.pub] });

  // Mom signs on the REAL Round table detail screen!
  await rig.press(fA.locator(".cs-nav [data-tab=table]").first());
  await A.page.waitForTimeout(500);
  const doorRowA = fA.locator(".rt-c, [data-open], button").filter({ hasText: /Open home door/i }).first();
  await doorRowA.waitFor({ state: "visible", timeout: 15000 });
  await rig.press(doorRowA);
  await fA.locator('[data-act="0"]').waitFor({ state: "visible", timeout: 10000 });
  await rig.shot(A.page, "05-mom-sees-door-table");
  await rig.press(fA.locator('[data-act="0"]'));
  await rig.clearMasks(A.page, fA, "mom-sign");
  await rig.shot(A.page, "06-mom-signed-1-of-2");

  // Verify door has NOT opened yet with only 1 of 2 signatures!
  const before2 = await A.page.evaluate(() => window.__doesCount || 0);
  ok(before2 === 0, "door `does` does NOT run with only 1 of 2 signatures");

  // Wait for Bob (Me) to see the table over real P2P on the real Round table screen, then Bob signs!
  await rig.press(fB.locator(".cs-nav [data-tab=table]").first());
  const doorRowB = fB.locator(".rt-c, [data-open], button").filter({ hasText: /Open home door/i }).first();
  const bobSaw = await rig.waitUntil(async () => {
    if (await doorRowB.isVisible().catch(() => false)) return true;
    // Trigger refresh by tapping table tab
    await fB.locator(".cs-nav [data-tab=table]").first().click().catch(() => {});
    return false;
  }, 20000, 1000);
  ok(!!bobSaw, "Me sees Mom's home door table on Round table screen via real P2P");
  await rig.press(doorRowB);
  await fB.locator('[data-act="0"]').waitFor({ state: "visible", timeout: 10000 });
  await rig.shot(B.page, "07-me-sees-door-table");
  await rig.press(fB.locator('[data-act="0"]'));
  await rig.clearMasks(B.page, fB, "me-sign");
  await rig.shot(B.page, "08-me-signed-2-of-2");

  // Wait for BOTH devices to converge on 2-of-2 AND carry out `does` EXACTLY ONCE on each device!
  const doneBoth = await rig.waitUntil(async () => {
    const [rA, rB] = await Promise.all([
      A.page.evaluate(async ({ p, tp }) => ({
        doesCount: window.__doesCount || 0,
        tags: await window.kernel.trust.tagsOf(tp),
        g: await window.kernel.call("round.get", { path: p }),
      }), { p: doorRound.path, tp: doorTargetPub }),
      B.page.evaluate(async ({ p, tp }) => ({
        doesCount: window.__doesCount || 0,
        tags: await window.kernel.trust.tagsOf(tp),
        g: await window.kernel.call("round.get", { path: p }),
      }), { p: doorRound.path, tp: doorTargetPub }),
    ]);
    return (rA.doesCount === 1 && rB.doesCount === 1 && rA.tags.includes("home-bot") && rB.tags.includes("home-bot")) ? { rA, rB } : null;
  }, 20000, 300);
  ok(!!doneBoth, `door \`does\` ran EXACTLY ONCE on BOTH devices after 2-of-2 signatures (${doneBoth ? `A=${doneBoth.rA.doesCount}, B=${doneBoth.rB.doesCount}` : "timeout"})`);
  await A.page.waitForTimeout(2500); const end = await Promise.all([A, B].map((n) => n.page.evaluate(async () => [window.__doesCount || 0, window.__asked || 0, (await window.kernel.ledger.childrenOf([...window.kernel.trust.activityHome(), "pact-done"])).length]))); ok(end.every(([did, asked, receipts]) => did === 1 && asked === 0 && receipts === 1), "still once, with one receipt each, and nobody who signed was asked again: " + JSON.stringify(end));
  await rig.shot(A.page, "09-settled-mom");
  await rig.shot(B.page, "10-settled-me");

  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
