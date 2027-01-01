// node test/flows/flow-8-split.mjs
// Flow 8: one person signs two things (crafted client) -> the other's device and a third one
//         find it themselves over real P2P, his trade freezes, nobody else's does.
import { startRig } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-8-split", { count: 3, basePort: 18180, sigPort: 13898 });
const [Liar, Alice, Bob] = rig.nodes;

try {
  await rig.signIn(Liar, { q1: "liar one", q2: "dark house", q3: "red coin", tid: "liar-f8" });
  await rig.signIn(Alice, { q1: "alice one", q2: "oak house", q3: "blue coin", tid: "alice-f8" });
  await rig.signIn(Bob, { q1: "bob one", q2: "pine house", q3: "green coin", tid: "bob-f8" });
  for (const N of [Liar, Alice, Bob]) await rig.openFromStart(N.page, /ConSense|共識/i);
  const fL = await rig.waitAppFrame(Liar.page, ".cs-nav");
  const fA = await rig.waitAppFrame(Alice.page, ".cs-nav");
  const fB = await rig.waitAppFrame(Bob.page, ".cs-nav");

  // Chain: Liar <-> Alice AND Alice <-> Bob (Bob has NEVER met Liar!)
  ok(!!(await rig.meetMutual(Liar, Alice, fL, fA)), "Liar & Alice met over real P2P");
  ok(!!(await rig.meetMutual(Alice, Bob, fA, fB)), "Alice & Bob met over real P2P");

  // All 3 sign shipped bond rule word and establish real bonds Liar--Alice and Alice--Bob
  for (const N of [Liar, Alice, Bob]) {
    await N.page.evaluate(async () => {
      window.kernel._bondConfirmWord = async () => true;
      await window.kernel.call("bond.word", { sign: true });
      await window.kernel.call("people.setLaw", [["town"], "friend", { row: "L", mode: "E", freq: 60 }]);
      await window.kernel.call("people.setLaw", [["town"], "friend", { row: "D", mode: "E", freq: 60 }]);
    });
  }
  const bondsReady = await rig.waitUntil(async () => {
    const [vA, vB] = await Promise.all([
      Alice.page.evaluate(() => window.kernel.call("bond.view")),
      Bob.page.evaluate(() => window.kernel.call("bond.view")),
    ]);
    return vA.bonds.some((x) => x.pub === Liar.pub) && vA.bonds.some((x) => x.pub === Bob.pub) && vB.bonds.some((x) => x.pub === Alice.pub);
  }, 20000, 300);
  ok(!!bondsReady, "Real bonds Liar--Alice and Alice--Bob active over real P2P");

  // Alice opens a round at ["town"] with Liar; Liar's crafted client signs TWO conflicting pact lines for same (lane, seq)!
  const rInfo = await Alice.page.evaluate(async (lp) => {
    const m = await window.kernel.call("matter.raise", [{ kind: "town.vote", text: "Build bridge?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["town"] }]);
    const r = await window.kernel.call("round.open", { at: ["town"], title: "Bridge vote", agenda: [m.path], who: { pubs: [window.kernel.id.pubHex, lp] }, rule: { pass: "half" } });
    return { mPath: m.path, rPath: r.path, pactId: r.pactId };
  }, Liar.pub);

  await Liar.page.evaluate(async ({ mPath, rPath, pactId }) => {
    const P = window.LT.Pact, R = window.LT.Rule, U = window.LT.U;
    const c = await P.open(pactId, mPath);
    const l1 = { v: 1, by: window.kernel.id.pubHex, realm: P.REALM, lane: "beef1111cafe", seq: 1, body: { pact: pactId, of: c.id, out: "yes", was: [], ts: Date.now() } };
    l1.sig = U.hex(await window.kernel.id.sign(R.linePayload(l1)));
    const l2 = { v: 1, by: window.kernel.id.pubHex, realm: P.REALM, lane: "beef1111cafe", seq: 1, body: { pact: pactId, of: c.id, out: "no", was: [], ts: Date.now() } };
    l2.sig = U.hex(await window.kernel.id.sign(R.linePayload(l2)));
    await window.kernel.db.writeJSON([...rPath, ".l", c.id, await P.nameOf(l1)], l1);
    await window.kernel.db.writeJSON([...rPath, ".l", c.id, await P.nameOf(l2)], l2);
  }, rInfo);

  // Alice opens Round table screen in ConSense -> reads the round -> Alice's device discovers the split itself & freezes Liar!
  await rig.press(fA.locator(".cs-nav [data-tab=table]").first());
  await Alice.page.waitForTimeout(600);
  const rRow = fA.locator(".rt-c, [data-open], button").filter({ hasText: /Bridge vote/i }).first();
  if (await rRow.isVisible({ timeout: 5000 }).catch(() => false)) await rig.press(rRow);

  const frozenBoth = await rig.waitUntil(async () => {
    // Re-read round on Alice so once both lines arrive via real P2P, LT.Pact.decide triggers bond echo automatically!
    await Alice.page.evaluate((p) => window.kernel.call("round.get", { path: p }).catch(() => null), rInfo.rPath);
    const [vA, vB] = await Promise.all([
      Alice.page.evaluate(() => window.kernel.call("bond.view")),
      Bob.page.evaluate(() => window.kernel.call("bond.view")),
    ]);
    const aFaded = vA.bonds.find((b) => b.pub === Liar.pub)?.state === "faded";
    const bEcho = vB.echoes.some((e) => e.who === Liar.pub);
    const abOk = vA.bonds.find((b) => b.pub === Bob.pub)?.state !== "faded" && vB.bonds.find((b) => b.pub === Alice.pub)?.state !== "faded";
    return (aFaded && bEcho && abOk) ? { aFaded, bEcho, abOk } : null;
  }, 25000, 400);
  ok(!!frozenBoth, "Alice & third device Bob BOTH freeze Liar automatically over real P2P; Alice<->Bob trade stays unfrozen!");

  // Show Liar's faded face / proof button on Alice's real People screen!
  await rig.press(fA.locator(".cs-nav [data-tab=people]").first());
  await Alice.page.waitForTimeout(600);
  await rig.shot(Alice.page, "01-alice-liar-faded");
  await rig.press(fB.locator(".cs-nav [data-tab=people]").first());
  await Bob.page.waitForTimeout(600);
  await rig.shot(Bob.page, "02-bob-echo-received-alice-unfrozen");

  // Verify Alice <-> Bob can STILL send TP while Bob refuses Liar!
  const [tryLiar, tryAlice] = await Bob.page.evaluate(async ({ lp, ap }) => {
    const rL = await window.kernel.call("bond.send", { to: lp, amt: 10000 });
    const qA = await window.kernel.call("bond.quote", { to: ap, amt: 10000 });
    const rA = qA && qA.ok ? await window.kernel.call("bond.send", { to: ap, amt: qA.amt, quote: qA.id }) : qA;
    return [rL, rA];
  }, { lp: Liar.pub, ap: Alice.pub });
  ok(!tryLiar.ok && /faded/i.test(tryLiar.why || "") && tryAlice && tryAlice.ok,
    "Bob refuses trade with Liar (faded) while Bob -> Alice trust points pass normally");

  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
