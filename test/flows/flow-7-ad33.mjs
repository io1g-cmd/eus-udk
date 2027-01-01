// node test/flows/flow-7-ad33.mjs
// Flow 7: AD33 (built pack) — enter, build, dig, open a table on the spot;
//         one goes offline, both act, they meet again: ONE world (bit-identical hash, nothing lost).
import { resolve } from "path";
import { startRig, EUS_ROOT } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const packDir = resolve(EUS_ROOT, "..", "dist", "eus-pack");
const rig = await startRig("flow-7-ad33", { count: 2, basePort: 18170, sigPort: 13897, packDir, gpu: true });
const [A, B] = rig.nodes;

try {
  await rig.signIn(A, { q1: "ad33 alpha", q2: "rome hill", q3: "gold sun", tid: "alice-f7" });
  await rig.signIn(B, { q1: "ad33 beta", q2: "tiber bridge", q3: "silver moon", tid: "bob-f7" });
  await rig.openFromStart(A.page, /ConSense|共識/i);
  await rig.openFromStart(B.page, /ConSense|共識/i);
  const fA = await rig.waitAppFrame(A.page, ".cs-nav");
  const fB = await rig.waitAppFrame(B.page, ".cs-nav");
  ok(!!(await rig.meetMutual(A, B, fA, fB)), "Alice & Bob met over real P2P");

  for (const N of [A, B]) {
    await N.page.evaluate(async () => {
      await window.kernel.call("people.setLaw", [["hub", "ad33"], "friend", { row: "L", mode: "E", freq: 60 }]);
      await window.kernel.call("people.setLaw", [["hub", "ad33"], "friend", { row: "D", mode: "E", freq: 60 }]);
    });
  }

  // Open AD 33 Earth from the real Start menu on BOTH browsers!
  await rig.openFromStart(A.page, /AD 33/i);
  await rig.openFromStart(B.page, /AD 33/i);
  const findAd33 = (page) => rig.waitUntil(async () => {
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      try { if (await f.evaluate(() => !!(window.__planet && window.__planet.ready && window.__worldline && window.__arch && window.__law))) return f; } catch {}
    }
    return null;
  }, 60000, 250);
  const gA = await findAd33(A.page);
  const gB = await findAd33(B.page);
  ok(!!gA && !!gB, "AD 33 Earth entered natively on both devices via Start menu");
  await rig.shot(A.page, "01-ad33-alice-entered");
  await rig.shot(B.page, "02-ad33-bob-entered");

  // 1) Online: Alice builds a stone wall & digs a 2-storey room, opens a law table on the spot!
  await gA.evaluate(async () => {
    window.__law.setPlace("r0:rome");
    const { engine, bridge } = window.__worldline;
    const { OP, MAT } = window.__arch;
    const w = await engine.commitArchOp({ kind: OP.WALL, id: 0, x0: 4000, z0: 4000, x1: 12000, z1: 4000, baseY: 3000, h: 3500, thick: 500, mat: MAT.stone }, { place: "r0:rome" });
    await bridge.publishEvent(w);
    const ug = await engine.commitPlanetEdits([{ kind: 0, shape: 2, c: [6371000000, 0, 0], ax: [1073741824, 0, 0], ay: [0, 1073741824, 0], az: [0, 0, 1073741824], hx: 4000, hy: 3000, hz: 4000, mat: 1 }], { place: "r0:rome" });
    await bridge.publishEvent(ug);
  });
  const prop = await gA.evaluate(() => window.__law.propose("r0:rome", { dailyBudget: 420, buildCost: 150, easeDays: 0 }));
  ok(prop && prop.mode === "eus" && !!prop.roundPath, "Opened real EUS Round Table on the spot inside AD 33");
  await rig.shot(A.page, "03-ad33-built-dug-table-opened");

  // Wait for Bob to see Alice's initial wall & dig before going offline
  const preSynced = await rig.waitUntil(async () => {
    const [hA, hB] = await Promise.all([
      gA.evaluate(() => window.__worldline.engine.stateHash()),
      gB.evaluate(() => window.__worldline.engine.stateHash()),
    ]);
    return hA === hB && (await gB.evaluate(() => window.__worldline.engine.eventCount)) >= 2;
  }, 20000, 250);
  ok(!!preSynced, "Bob synced Alice's initial wall & dig over real P2P");

  // 2) Bob goes OFFLINE (closes P2P links) — BOTH act while completely parted!
  await B.page.evaluate(() => {
    window.__savedSig = window.kernel.config.signalUrl;
    for (const p of [...window.kernel.p2p.peers.values()]) window.kernel.p2p._drop(p);
    window.kernel.p2p.signal.close();
  });
  await A.page.waitForTimeout(500);

  await gA.evaluate(async () => {
    const { engine, bridge } = window.__worldline;
    const { OP, MAT } = window.__arch;
    const h = await engine.commitArchOp({ kind: OP.HOUSE, id: 0, cx: 18000, cz: 4000, baseY: 3000, w: 6000, d: 6000, floors: 1, floorH: 3000, rot: 0, mat: MAT.stone, roof: 0 }, { place: "r0:rome" });
    await bridge.publishEvent(h);
  });
  await gB.evaluate(async () => {
    const { engine, bridge } = window.__worldline;
    const { OP, MAT } = window.__arch;
    const h = await engine.commitArchOp({ kind: OP.HOUSE, id: 0, cx: -18000, cz: 4000, baseY: 3000, w: 5000, d: 5000, floors: 1, floorH: 3000, rot: 0, mat: MAT.wood, roof: 1 }, { place: "r0:rome" });
    await bridge.publishEvent(h);
  });
  await rig.shot(A.page, "04-ad33-alice-parted");
  await rig.shot(B.page, "05-ad33-bob-offline-parted");

  // 3) Bob comes back online and they meet again -> ONE world (identical stateHash, all 3 buildings + dig kept)!
  await B.page.evaluate(async (ap) => {
    await window.kernel.setConfig({ signalUrl: window.__savedSig, signals: [window.__savedSig] });
    const end = Date.now() + 10000;
    while (Date.now() < end && !window.kernel.p2p._loggedIn) await new Promise((r) => setTimeout(r, 100));
    await window.kernel.reach(ap, "", 10000).catch(() => null);
  }, A.pub);

  const converged = await rig.waitUntil(async () => {
    const [sA, sB] = await Promise.all([
      gA.evaluate(() => window.__worldline.engine.stateSummary()),
      gB.evaluate(() => window.__worldline.engine.stateSummary()),
    ]);
    return (sA.hash === sB.hash && sA.architectActiveOps === 3 && sB.architectActiveOps === 3 && sA.planetActiveEdits >= 1) ? { sA, sB } : null;
  }, 25000, 300);
  ok(!!converged, `After reconnecting: ONE bit-identical world (hash=${converged?.sA.hash}, builds=${converged?.sA.architectActiveOps}, digs=${converged?.sA.planetActiveEdits})`);
  await rig.shot(A.page, "06-ad33-merged-one-world");

  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail)));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
