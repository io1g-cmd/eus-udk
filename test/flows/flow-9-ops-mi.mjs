// node test/flows/flow-9-ops-mi.mjs
// Flow 9: every step of Flows 1 to 8 driven through `ops` (/hub/engine/ops) and through `mi`
//         (/hub/engine/mi/<agent>) WITHOUT touching a screen (real processes, real P2P, real Gate).
//         Honest inventory of every step that works, is host-only by design, or has no headless cmd.
import { startRig } from "./helper.mjs";

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok  ", n)) : (fail++, console.error("FAIL:", n)); };

const rig = await startRig("flow-9-ops-mi", { count: 3, basePort: 18190, sigPort: 13899 });
const [A, B, C] = rig.nodes; // Alice, Bob, Liar (for Flow 8)

const gaps = [];
const noteGap = (flow, step, channel, why) => {
  gaps.push({ flow, step, channel, why });
  console.log(`gap  [Flow ${flow} · ${channel}] ${step} -> ${why}`);
};

/** Run one command through the REAL Gate for either `ops` (/hub/engine/ops) or `mi` (/hub/engine/mi/bot). */
async function callVia(node, via, ref, params) {
  return node.page.evaluate(async ({ via, ref, params }) => {
    const k = window.kernel;
    const app = via === "ops"
      ? { path: ["hub", "engine", "ops"], name: "Ops", key: "hub/engine/ops" }
      : { path: ["hub", "engine", "mi", "bot"], name: "Bot", key: "hub/engine/mi/bot" };
    const args = params === undefined ? [ref] : [ref, params];
    try {
      const value = await window.LT.Gate.exec(k, app, "call", args);
      return { ok: true, value };
    } catch (e) {
      return { ok: false, name: (e && e.name) || "", code: (e && e.code) || "", error: String((e && e.message) || e) };
    }
  }, { via, ref, params });
}
const showErr = (tag, r) => { if (!r || !r.ok) console.log("  ERR", tag, JSON.stringify(r)); return r; };

try {
  // Bootstrap sign-in (pre-session; ops & mi only exist inside a signed-in kernel)
  noteGap(1, "first open -> sign in", "ops & mi", "pre-session bootstrap (no ops/mi exists before identity unlock)");
  await rig.signIn(A, { q1: "ops nine alpha", q2: "quiet desk", q3: "green tea", tid: "alice-f9" });
  await rig.signIn(B, { q1: "ops nine beta",  q2: "warm room",  q3: "black ink", tid: "bob-f9" });
  await rig.signIn(C, { q1: "ops nine liar",  q2: "cold hall",  q3: "grey rock", tid: "liar-f9" });

  // Prepare each node: create a real MI agent (`bot`), pre-grant `ops` and `bot` normal app policies,
  // and auto-answer OS confirmation hooks (representing the human approving the system prompt without a screen).
  for (const N of [A, B, C]) {
    await N.page.evaluate(async () => {
      const k = window.kernel;
      k._bondConfirmWord = async () => true;
      k._bondConfirmKnow = async () => true;
      k._bondConfirm = async () => "raise";
      if (window.LT.ui) {
        window.LT.ui.confirm = async () => true;
        window.LT.ui.choice = async (_t, cs) => (Array.isArray(cs) && cs[0] && cs[0].id != null ? cs[0].id : "once");
        window.LT.ui.alert = async () => {};
      }
      await k.call("mi.create", { id: "bot", name: "Bot", description: "Flow 9 test agent" });
      for (const appPath of [["hub", "engine", "ops"], ["hub", "engine", "mi", "bot"]]) {
        await window.LT.Gate.setPolicy(k, appPath, {
          write: "allow", net: "allow", bond: "allow", ties: "allow", social: "allow", key: "allow",
          civic: "allow",
        });
      }
    });
  }

  // Test EVERY flow step through BOTH `ops` AND `mi` (Alice drives `ops` & `mi`, Bob drives `mi` & `ops`)!

  // =========================================================================================
  // FLOW 1: card -> meet by code -> message each way -> bond word -> trust points each way
  // =========================================================================================
  const cardA = await callVia(A, "ops", "people.card");
  const cardB = await callVia(B, "mi",  "people.card");
  ok(cardA.ok && cardB.ok && /^eus1\//.test(cardA.value.text) && /^eus1\//.test(cardB.value.text),
    "F1 (ops & mi): people.card returns contact cards without screen");

  const meetA = await callVia(A, "ops", "people.meet", { card: cardB.value.text });
  const meetB = await callVia(B, "mi",  "people.meet", { card: cardA.value.text });
  ok(meetA.ok && meetB.ok && meetA.value.pub === B.pub && meetB.value.pub === A.pub,
    "F1 (ops & mi): people.meet parses card, links friend, and connects over real P2P");

  // Also test net.reach directly through both ops and mi
  const reachA = await callVia(A, "ops", "net.reach", { pub: B.pub, tid: B.tid });
  const reachB = await callVia(B, "mi",  "net.reach", { pub: A.pub, tid: A.tid });
  ok(reachA.ok && reachA.value.ok && reachB.ok && reachB.value.ok,
    "F1 (ops & mi): net.reach establishes live authed P2P session");

  // Messages both ways via social.send + social.messages
  const sA = await callVia(A, "ops", "social.send", { to: B.pub, tid: B.tid, text: "hello from ops", retry: true });
  const sB = await callVia(B, "mi",  "social.send", { to: A.pub, tid: A.tid, text: "reply from mi",  retry: true });
  ok(sA.ok && sB.ok, "F1 (ops & mi): social.send sends messages each way");
  const msgsOk = await rig.waitUntil(async () => {
    const mA = await callVia(A, "mi",  "social.messages", { pub: B.pub, tid: B.tid });
    const mB = await callVia(B, "ops", "social.messages", { pub: A.pub, tid: A.tid });
    return mA.ok && mB.ok
      && mA.value.items.some((x) => x.text === "reply from mi")
      && mB.value.items.some((x) => x.text === "hello from ops");
  }, 15000, 350);
  ok(!!msgsOk, "F1 (ops & mi): social.messages reads messages both ways over real P2P");

  // Sign bond word & send 0.02 TP each way via ops & mi
  const wA = await callVia(A, "ops", "bond.word", { sign: true });
  const wB = await callVia(B, "mi",  "bond.word", { sign: true });
  ok(wA.ok && wA.value.signed && wB.ok && wB.value.signed, "F1 (ops & mi): bond.word signs rule word");
  const bonded = await rig.waitUntil(async () => {
    const vA = await callVia(A, "ops", "bond.view");
    const vB = await callVia(B, "mi",  "bond.view");
    return vA.ok && vB.ok
      && vA.value.bonds.some((b) => b.pub === B.pub && b.state === "live")
      && vB.value.bonds.some((b) => b.pub === A.pub && b.state === "live");
  }, 15000, 300);
  ok(!!bonded, "F1 (ops & mi): mutual live bond visible via bond.view");
  const tpAB = await callVia(A, "ops", "bond.send", { to: B.pub, amt: 20000 });
  const tpBA = await callVia(B, "mi",  "bond.send", { to: A.pub, amt: 20000 });
  ok(tpAB.ok && tpAB.value.ok && tpBA.ok && tpBA.value.ok, "F1 (ops & mi): 0.02 TP sent each way");

  // =========================================================================================
  // FLOW 2: Round table (2 of 2) + matter with `does` executes ONCE on both devices
  // =========================================================================================
  const doorTargetPub = "9".repeat(64);
  for (const [N, via] of [[A, "ops"], [B, "mi"]]) {
    await callVia(N, via, "people.setLaw", [["home"], "friend", { row: "L", mode: "E", freq: 60 }]);
    await callVia(N, via, "people.setLaw", [["home"], "friend", { row: "D", mode: "E", freq: 60 }]);
    await N.page.evaluate(() => {
      window.__f9Does = 0;
      window.kernel._matterConfirmDoes = async () => { window.__f9Does++; return true; };
    });
  }
  const mDoor = showErr("mDoor", await callVia(A, "ops", "matter.raise", [{
    kind: "home.door", text: "Open home door (ops)",
    acts: [
      { id: "open", label: "Open", does: { op: "people.link", params: ["door@home", doorTargetPub, "open-door"] } },
      { id: "keep", label: "Keep shut" },
    ],
  }, { at: ["home"] }]));
  await callVia(B, "mi", "round.recognise", { add: { tag: "friend", about: ["home"] } });
  const rDoor = showErr("rDoor", await callVia(A, "ops", "round.open", {
    at: ["home"], agenda: [mDoor.value && mDoor.value.path], title: "Home door via ops/mi",
    who: { pubs: [A.pub, B.pub] }, rule: { pass: "all", by: "person" },
  }));
  ok(mDoor.ok && rDoor.ok && !!rDoor.value.path, "F2 (ops): matter.raise + round.open created 2-of-2 table");
  const ansA = showErr("ansA", await callVia(A, "ops", "round.answer", { path: rDoor.value && rDoor.value.path, matter: mDoor.value && mDoor.value.path, act: "open" }));
  ok(ansA.ok, "F2 (ops): Alice signed round.answer (1 of 2)");
  // Wait for Bob to see the round via real P2P, then Bob signs through `mi`!
  const bSawRound = await rig.waitUntil(async () => {
    const g = await callVia(B, "mi", "round.get", { path: rDoor.value.path });
    return g.ok && g.value && g.value.path;
  }, 15000, 300);
  ok(!!bSawRound, "F2 (mi): Bob sees round table over real P2P via round.get");
  const ansB = showErr("ansB", await callVia(B, "mi", "round.answer", { path: rDoor.value && rDoor.value.path, matter: mDoor.value && mDoor.value.path, act: "open" }));
  ok(ansB.ok, "F2 (mi): Bob signed round.answer (2 of 2)");
  const f2Done = await rig.waitUntil(async () => {
    await callVia(A, "ops", "round.get", { path: rDoor.value.path });
    await callVia(B, "mi",  "round.get", { path: rDoor.value.path });
    const [dA, dB] = await Promise.all([
      A.page.evaluate(() => window.__f9Does || 0),
      B.page.evaluate(() => window.__f9Does || 0),
    ]);
    return dA === 1 && dB === 1;
  }, 15000, 350);
  ok(!!f2Done, "F2 (ops & mi): `does` carried out EXACTLY ONCE on both devices after 2-of-2");

  // =========================================================================================
  // FLOW 3: Identity lock — ALL lock.view/cases/write/propose/sign/move.* are HOST_ONLY in core/gate.js:34!
  // =========================================================================================
  const lvOps = await callVia(A, "ops", "lock.view", {});
  const lwOps = await callVia(A, "ops", "lock.write", { factor: { kind: "password", password: "Test-Lock-Word-2027!" } });
  const lwMi  = await callVia(A, "mi",  "lock.write", { factor: { kind: "password", password: "Test-Lock-Word-2027!" } });
  const lsOps = await callVia(A, "ops", "lock.sign", { old: B.pub, out: C.pub });
  const lmMi  = await callVia(A, "mi",  "lock.move.start", { newAnswers: ["x", "y", "z"] });
  ok(!lvOps.ok && !lwOps.ok && !lwMi.ok && !lsOps.ok && !lmMi.ok,
    "F3 (ops & mi): lock.* strictly HOST_ONLY in core/gate.js:34 & core/lock.js assertHostOnly (security boundary)");
  noteGap(3, "lock.view / lock.cases / lock.write / lock.propose / lock.sign / lock.move.start", "ops & mi", "host-only by design (core/gate.js:34 HOST_ONLY + core/lock.js assertHostOnly — no app or agent may inspect or alter identity lock)");

  // =========================================================================================
  // FLOW 4: Block in WorldTalk via ops/mi -> game, ConSense, TP still pass -> unblock
  // =========================================================================================
  for (const [N, via] of [[A, "ops"], [B, "mi"]]) {
    showErr("law4L", await callVia(N, via, "people.setLaw", [["hub", "game"], "friend", { row: "L", mode: "E", freq: 60 }]));
    showErr("law4D", await callVia(N, via, "people.setLaw", [["hub", "game"], "friend", { row: "D", mode: "E", freq: 60 }]));
  }
  const blk = await callVia(A, "ops", "social.block", { pub: B.pub, on: true, app: ["hub", "worldtalk"] });
  const blist = await callVia(A, "ops", "social.blocked", { app: ["hub", "worldtalk"] });
  const miCrossBlk = await callVia(A, "mi", "social.block", { pub: B.pub, on: false, app: ["hub", "worldtalk"] });
  ok(blk.ok && blk.value.blocked && blist.ok && blist.value.pubs.includes(B.pub) && !miCrossBlk.ok,
    "F4 (ops & mi): ops blocks Bob in WorldTalk; mi agent cannot alter another app's block list (security boundary)");
  noteGap(4, "social.block on hub/worldtalk from mi agent", "mi", "blocked by design (core/social.js:385 — non-sys apps/agents may only block on their own path; ops succeeds)");
  showErr("gameWrite", await callVia(B, "mi", "db.writeJSON", [["hub", "game", "f9"], { move: "d2d4" }]));
  const gameM = showErr("gameMatter", await callVia(B, "mi", "matter.raise", [{ kind: "game.invite", text: "Game invite while WT-blocked", acts: [{ id: "ok", label: "OK" }] }, { at: ["hub", "game"] }]));
  const f4Still = await rig.waitUntil(async () => {
    await callVia(A, "ops", "net.need", [["hub", "game", "f9"]]);
    const g = await callVia(A, "ops", "db.inspect", [["hub", "game", "f9"]]);
    const m = gameM.ok ? await callVia(A, "mi", "matter.get", { path: gameM.value.path }) : { ok: false };
    return g.ok && g.value && g.value.n >= 1 && m.ok && m.value && (m.value.body || m.value.path);
  }, 15000, 350);
  const f4Tp = await callVia(B, "mi", "bond.send", { to: A.pub, amt: 5000 });
  ok(!!f4Still && f4Tp.ok && f4Tp.value.ok, "F4 (ops & mi): game, ConSense, and TP still pass while WorldTalk-blocked");
  const unblk = await callVia(A, "ops", "social.block", { pub: B.pub, on: false, app: ["hub", "worldtalk"] });
  ok(unblk.ok && !unblk.value.blocked, "F4 (ops): social.block unblocks Bob in WorldTalk");

  // =========================================================================================
  // FLOW 5: 12 leave requests collapse into 1 pile -> 1 call approves all 12; large payment separate
  // =========================================================================================
  for (const [N, via] of [[A, "ops"], [B, "mi"]]) {
    await callVia(N, via, "people.setLaw", [["company"], "friend", { row: "L", mode: "E", freq: 60 }]);
    await callVia(N, via, "people.setLaw", [["company"], "friend", { row: "D", mode: "E", freq: 60 }]);
  }
  const leavePaths = [];
  for (let i = 1; i <= 12; i++) {
    const r = await callVia(B, "ops", "matter.raise", [{ kind: "hr.leave", text: `Leave #${i}`, weight: 0, acts: [{ id: "ok", label: "Approve" }] }, { at: ["company", "hr"] }]);
    if (i === 1) showErr("leave1", r);
    if (r.ok && r.value && r.value.path) leavePaths.push(r.value.path);
  }
  const bigPay = showErr("bigPay", await callVia(B, "mi", "matter.raise", [{ kind: "finance.payout", text: "Wire 25,000 TP", weight: 3, acts: [{ id: "ok", label: "Approve" }] }, { at: ["company", "fin"] }]));
  const list5 = await rig.waitUntil(async () => {
    for (const lp of leavePaths) await callVia(A, "ops", "matter.get", { path: lp });
    const l = await callVia(A, "ops", "matter.view", { state: "open" });
    const rows = (l.ok && l.value && (l.value.rows || l.value.items || l.value.piles)) || [];
    const hit = rows.find((x) => (x.n || x.count) === 12);
    return hit ? { hit, rows } : null;
  }, 20000, 400);
  if (!list5) console.log("  view5 now:", JSON.stringify(await callVia(A, "ops", "matter.view", { state: "open" })));
  const leavePile = list5 && list5.hit;
  const pileKey = leavePile && (leavePile.pile || leavePile.key || leavePile.id);
  ok(!!leavePile && !!pileKey, `F5 (ops): 12 leave requests collapse into 1 pile (n=${leavePile?.n || leavePile?.count})`);
  if (pileKey) {
    const ans12 = showErr("ans12", await callVia(A, "mi", "matter.answer", { pile: pileKey, act: "ok" }));
    const after12 = await callVia(A, "ops", "matter.list", { at: ["company", "hr"], state: "open" });
    ok(ans12.ok && after12.ok && after12.value.total === 0, "F5 (mi): ONE matter.answer({pile}) approved all 12 leave requests");
  }
  if (bigPay.ok) {
    const payGet = showErr("payGet", await callVia(A, "ops", "matter.get", { path: bigPay.value.path }));
    const payAns = showErr("payAns", await callVia(A, "ops", "matter.answer", { paths: [bigPay.value.path], act: "ok" }));
    ok(payGet.ok && payAns.ok, "F5 (ops): large payment inspected (matter.get) then approved (matter.answer)");
  }

  // =========================================================================================
  // FLOW 6: Hub — publish v1, get from peer, v2 appears, table about version, switch
  // =========================================================================================
  const appPath = ["hub", "f9-chess"];
  for (const [N, via] of [[A, "ops"], [B, "mi"]]) {
    await callVia(N, via, "people.setLaw", [["hub"], "friend", { row: "L", mode: "E", freq: 60 }]);
    await callVia(N, via, "people.setLaw", [["hub"], "friend", { row: "D", mode: "E", freq: 60 }]);
  }
  const pub1 = await callVia(B, "ops", "pkg.publish", {
    path: appPath, name: "F9 Chess", version: "1.0.0",
    source: "registerApp('f9-chess', (c) => { c.textContent = 'v1'; });",
  });
  ok(pub1.ok && pub1.value.version === "1.0.0", "F6 (ops): Bob published v1.0.0 via pkg.publish");
  const gotV1 = await rig.waitUntil(async () => {
    const inf = await callVia(A, "mi", "pkg.info", { path: appPath });
    return inf.ok && inf.value && inf.value.version === "1.0.0";
  }, 15000, 350);
  ok(!!gotV1, "F6 (mi): Alice discovered v1.0.0 via pkg.info over real P2P");
  const inst1 = showErr("inst1", await callVia(A, "ops", "pkg.act", { path: appPath, action: "install" }));
  const stDenied = await callVia(A, "mi", "pkg.status", { path: appPath });
  if (!stDenied.ok) noteGap(6, "pkg.status on another program", "ops & mi", "blocked by design (core/pkg.js — sandboxed apps may only read their own pkg.status row; pkg.info / pkg.versions / pkg.updates work)");
  const st1 = await rig.waitUntil(async () => {
    const st = await A.page.evaluate((p) => window.kernel.call("pkg.status", { path: p }), appPath);
    return st && st.items[0] && st.items[0].runs && st.items[0].runs.version === "1.0.0";
  }, 15000, 300);
  ok(inst1.ok && !!st1, "F6 (ops & mi): Alice installed v1.0.0 via pkg.act");

  const pub2 = showErr("pub2", await callVia(B, "mi", "pkg.publish", {
    path: appPath, name: "F9 Chess", version: "2.0.0", notes: "v2 via mi",
    source: "registerApp('f9-chess', (c) => { c.textContent = 'v2'; });",
  }));
  const sawV2 = await rig.waitUntil(async () => {
    const vs = await callVia(A, "ops", "pkg.versions", { path: appPath });
    return vs.ok && Array.isArray(vs.value && vs.value.versions) && vs.value.versions.some((v) => v.version === "2.0.0");
  }, 15000, 350);
  const tblV2 = showErr("tblV2", await callVia(A, "mi", "about.propose", { path: appPath, hash: pub2.value.hash, text: "Adopt v2.0.0?" }));
  const swV2 = showErr("swV2", await callVia(A, "ops", "pkg.act", { path: appPath, action: "switch" }));
  const st2 = await rig.waitUntil(async () => {
    const st = await A.page.evaluate((p) => window.kernel.call("pkg.status", { path: p }), appPath);
    return st && st.items[0] && st.items[0].runs && st.items[0].runs.version === "2.0.0";
  }, 15000, 300);
  ok(pub2.ok && !!sawV2 && tblV2.ok && swV2.ok && !!st2, "F6 (ops & mi): v2.0.0 seen via pkg.versions, table opened (about.propose), switched via pkg.act");

  // =========================================================================================
  // FLOW 7: AD33 — offline/online & world data/table via ops/mi; 3D build/dig has no headless cmd
  // =========================================================================================
  noteGap(7, "AD33 3D enter / build / dig", "ops & mi", "no headless ad33.* kernel service (AD33 worldline runs inside 3D WebGL app frame; net.stop/net.start/db.*/round.open work headlessly)");
  const stopB = await callVia(B, "ops", "net.stop");
  const startB = await callVia(B, "mi", "net.start");
  ok(stopB.ok && startB.ok, "F7 (ops & mi): net.stop / net.start toggle offline/online headlessly");

  // =========================================================================================
  // FLOW 8: Split-signing detection & freeze verification via ops & mi (3rd node Liar)
  // =========================================================================================
  const cardC = await callVia(C, "ops", "people.card");
  await callVia(A, "ops", "people.meet", { card: cardC.value.text });
  await callVia(C, "ops", "people.meet", { card: cardA.value.text });
  await callVia(C, "ops", "bond.word", { sign: true });
  await rig.waitUntil(async () => {
    const v = await callVia(A, "ops", "bond.view");
    return v.ok && v.value.bonds.some((b) => b.pub === C.pub && b.state === "live");
  }, 15000, 300);
  // Crafted client double-signs on C on a real round under ["town"] (adversarial action, not a user command)
  noteGap(8, "craft conflicting double-signed line", "ops & mi", "adversarial forged client action (intentionally not exposed as an ops/mi user command)");
  for (const N of [A, B, C]) {
    await callVia(N, "ops", "people.setLaw", [["town"], "friend", { row: "L", mode: "E", freq: 60 }]);
    await callVia(N, "ops", "people.setLaw", [["town"], "friend", { row: "D", mode: "E", freq: 60 }]);
  }
  const mSplit = await callVia(C, "ops", "matter.raise", [{ kind: "town.vote", text: "F9 bridge vote", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["town"] }]);
  const rSplit = await callVia(C, "ops", "round.open", { at: ["town"], agenda: [mSplit.value.path], title: "F9 bridge vote", who: { pubs: [C.pub, A.pub] }, rule: { pass: "half", by: "person" } });
  const rSplitDoc = await callVia(C, "ops", "round.get", { path: rSplit.value.path });
  const pactId = (rSplitDoc.value && rSplitDoc.value.doc && rSplitDoc.value.doc.pactId) || rSplit.value.pactId;
  await C.page.evaluate(async ({ mPath, rPath, pactId }) => {
    const P = window.LT.Pact, R = window.LT.Rule, U = window.LT.U;
    const c = await P.open(pactId, mPath);
    const l1 = { v: 1, by: window.kernel.id.pubHex, realm: P.REALM, lane: "beef9999cafe", seq: 1, body: { pact: pactId, of: c.id, out: "yes", was: [], ts: Date.now() } };
    l1.sig = U.hex(await window.kernel.id.sign(R.linePayload(l1)));
    const l2 = { v: 1, by: window.kernel.id.pubHex, realm: P.REALM, lane: "beef9999cafe", seq: 1, body: { pact: pactId, of: c.id, out: "no", was: [], ts: Date.now() } };
    l2.sig = U.hex(await window.kernel.id.sign(R.linePayload(l2)));
    await window.kernel.db.writeJSON([...rPath, ".l", c.id, await P.nameOf(l1)], l1);
    await window.kernel.db.writeJSON([...rPath, ".l", c.id, await P.nameOf(l2)], l2);
  }, { mPath: mSplit.value.path, rPath: rSplit.value.path, pactId });
  // Verify Alice & Bob detect the freeze & echo purely through ops & mi!
  const f8Detected = await rig.waitUntil(async () => {
    await callVia(A, "ops", "round.get", { path: rSplit.value.path });
    const vA = await callVia(A, "mi",  "bond.view");
    const vB = await callVia(B, "ops", "bond.view");
    const aFaded = vA.ok && vA.value.bonds.some((x) => x.pub === C.pub && x.state === "faded");
    const bEcho  = vB.ok && vB.value.echoes.some((e) => e.who === C.pub);
    return aFaded && bEcho;
  }, 20000, 400);
  const f8TradeAB = await callVia(A, "ops", "bond.send", { to: B.pub, amt: 5000 });
  const f8TradeAC = await callVia(A, "mi",  "bond.send", { to: C.pub, amt: 5000 });
  ok(!!f8Detected && f8TradeAB.ok && f8TradeAB.value.ok && (!f8TradeAC.ok || !f8TradeAC.value.ok),
    "F8 (ops & mi): Alice & Bob detect Liar's split via bond.echo/bond.view, freeze Liar, keep Alice<->Bob live");

  console.log("GAPS:", JSON.stringify(gaps, null, 2));
  console.log("FLOW_RESULT:", JSON.stringify(rig.finish(pass, fail, { gaps })));
} finally {
  await rig.close();
}
process.exit(fail ? 1 : 0);
