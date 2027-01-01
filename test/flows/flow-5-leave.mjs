// node test/flows/flow-5-leave.mjs
// Flow 5: twelve leave requests are ONE line and ONE held press; a large payment opens first and needs two.
import { startRig } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-5-leave", { count: 2, basePort: 18150, sigPort: 13895 });
const [A, B] = rig.nodes;

try {
  await rig.signIn(A, { q1: "co mgr", q2: "office desk", q3: "green pen", tid: "mgr-f5" });
  await rig.signIn(B, { q1: "co staff", q2: "floor desk", q3: "blue pen", tid: "staff-f5" });
  await rig.openFromStart(A.page, /ConSense|共識/i);
  await rig.openFromStart(B.page, /ConSense|共識/i);
  const fA = await rig.waitAppFrame(A.page, ".cs-nav");
  const fB = await rig.waitAppFrame(B.page, ".cs-nav");
  ok(!!(await rig.meetMutual(A, B, fA, fB)), "Manager & Staff met over real P2P");

  // Share ["company"] realm so Staff's 12 leave requests & 1 large payment sync to Manager over real P2P!
  for (const N of [A, B]) {
    await N.page.evaluate(async () => {
      await window.kernel.call("people.setLaw", [["company"], "friend", { row: "L", mode: "E", freq: 60 }]);
      await window.kernel.call("people.setLaw", [["company"], "friend", { row: "D", mode: "E", freq: 60 }]);
    });
  }

  // Staff submits 12 routine leave requests (same kind + same acts -> pile!) + 1 weighty large payment (weight: 3 -> opens first!)
  const raised = await B.page.evaluate(async () => {
    const leavePaths = [];
    for (let i = 1; i <= 12; i++) {
      const m = await window.kernel.call("matter.raise", [{
        kind: "hr.leave",
        text: `Leave request #${i} (1 day)`,
        facts: [{ k: "days", v: 1, t: "num" }],
        acts: [{ id: "approve", label: "Approve" }, { id: "decline", label: "Decline" }],
        weight: 0,
      }, { at: ["company", "hr"] }]);
      leavePaths.push(m.path);
    }
    const pay = await window.kernel.call("matter.raise", [{
      kind: "finance.payout",
      text: "Wire 25,000 TP to supplier",
      facts: [{ k: "amount", v: 25000 * 1e6, t: "tp" }],
      acts: [{ id: "approve", label: "Approve" }, { id: "hold", label: "Hold" }],
      weight: 3,
    }, { at: ["company", "finance"] }]);
    return { leavePaths, payPath: pay.path };
  });

  // Manager goes to ConSense > Now and waits for ALL 12 leave requests (collapsed × 12) + large payment on screen via real P2P!
  await rig.press(fA.locator(".cs-nav [data-tab=home]").first());
  const allArrived = await rig.waitUntil(async () => {
    const t = await fA.locator("body").innerText().catch(() => "");
    return /×\s*12|12\s*×/i.test(t) && /25,000 TP/i.test(t);
  }, 20000, 300);
  ok(!!allArrived, "All 12 leave requests + 1 large payment arrived on Manager via real P2P");

  // Refresh Now screen
  await rig.press(fA.locator(".cs-nav [data-tab=home]").first());
  await A.page.waitForTimeout(700);
  await rig.shot(A.page, "01-now-12-leaves-and-large-pay");

  // 1) Check the 12 leave requests are collapsed into ONE line (`× 12`) with ONE held press (`button[data-act=0].many`)!
  const leaveRow = fA.locator(".rw").filter({ hasText: /Leave request/i }).first();
  const leaveRowText = await leaveRow.innerText().catch(() => "");
  const leaveHoldBtn = leaveRow.locator("button[data-act='0'].many");
  const isOneLinePile = /×\s*12|12/.test(leaveRowText) && await leaveHoldBtn.isVisible().catch(() => false);
  ok(isOneLinePile, `12 leave requests collapse into ONE row with held-press action (${leaveRowText.replace(/\s+/g, " ").slice(0, 60)})`);

  // Perform ONE held press on the 12-leave pile!
  const pBeforeLeave = rig.getPresses();
  await rig.holdPress(leaveHoldBtn, 850);
  await rig.clearMasks(A.page, fA, "approve-12-leaves");
  await A.page.waitForTimeout(700);
  await rig.shot(A.page, "02-after-one-held-press-12-leaves");
  const leavesDone = await A.page.evaluate(async () => {
    const l = await window.kernel.call("matter.list", { at: ["company", "hr"], state: "open", limit: 20 });
    return l.items ? l.items.length : -1;
  });
  ok(leavesDone === 0, `ALL 12 leave requests approved in ${rig.getPresses() - pBeforeLeave} press(es) (remaining open=${leavesDone})`);

  // 2) Large payment MUST open first (`data-look` button, NOT direct `data-act=0`!) and need TWO presses!
  const payRow = fA.locator(".rw").filter({ hasText: /Wire 25,000 TP/i }).first();
  const lookBtn = payRow.locator("button[data-look]");
  const directAct = payRow.locator("button[data-act='0']");
  const opensFirst = (await lookBtn.isVisible().catch(() => false)) && !(await directAct.isVisible().catch(() => false));
  ok(opensFirst, "Large payment (weight 3) has NO 1-tap approve on the row — must open first (data-look)");

  const pBeforePay = rig.getPresses();
  await rig.press(lookBtn); // Press #1: open the full card!
  await A.page.waitForTimeout(400);
  await rig.shot(A.page, "03-large-payment-opened-card");
  const cardApprove = fA.locator(".ca-as button[data-act='0'], aside [data-act='0']").first();
  await cardApprove.waitFor({ state: "visible", timeout: 10000 });
  await rig.press(cardApprove); // Press #2: sign the opened card!
  await rig.clearMasks(A.page, fA, "approve-large-pay");
  await A.page.waitForTimeout(600);
  await rig.shot(A.page, "04-large-payment-done");
  const payOpen = await A.page.evaluate(async () => {
    const l = await window.kernel.call("matter.list", { at: ["company", "finance"], state: "open", limit: 10 });
    return l.items ? l.items.length : -1;
  });
  ok(payOpen === 0 && (rig.getPresses() - pBeforePay) >= 2, `Large payment required opening first + 2nd press to approve (${rig.getPresses() - pBeforePay} presses)`);

  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
