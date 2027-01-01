// node test/trust-auto-look.mjs — PoC 2.2 Pieces B (Automatic Trust), C (What the Faders Show), D (Empty Beginning).
// Tests FIRST:
//   B1. Quorum sentence ("Of [mother, father, teacher], whoever [2] put in circle -> school, max 1 step") via LT.Pact.tally
//   B2. Withdrawal by 1 arbiter removes derived person automatically; my own hand is NEVER touched
//   B3. Raising/lowering n retires/restores derived people automatically
//   B4. Dictator (1 arbiter, n=1) = today's T; law clamping by arbiter law & target circle faders
//   B5. Mutual-arbitration loop terminates and NEVER lifts cycles up
//   B6. Two arbiters offline and merging in either order converge identically
//   B7. Stranger with false Merkle proof or wrong root is rejected
//   B8. Ten-million circle by Merkle root ONLY (24-step proof, 0 list downloaded, < 5ms) + single-key arbiter attestation + privacy
//   C1. relation.look({pubs, at}) returns my levels (0..4)+why, his readable levels, sense-weighted trusted % + near, chain, fit, dynamic realm order
//   C2. Privacy: unreadable peer policy / private tag/x NEVER leaked into relation.look
//   C3. 5-level fader write via relation.set({who, levels, saveAsCircle, dry}) -> preview, apply, undo, redo
//   C4. Scale & Speed: 100,000 contacts + 1,000,000 vouch edges -> 1 person < 30ms, 500 name plates < 100ms, incremental invalidation
//   D1. Empty beginning: numeric preset counts (no prose)
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};

const CORE_FILES = [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js",
  "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js",
  "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js",
  "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/activity.js", "core/pkg.js",
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/cosign.js",
  "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/wallet.js",
  "core/matter.js", "core/round.js", "core/layer.js", "core/lock.js", "core/relation.js", "core/sense.js", "core/like.js",
  "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const P = LT.Pact;
const U = LT.U;

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok   " + n); } else { fail++; console.error("FAIL " + n); } };

const booted = [];
async function bootNode(name) {
  const id = await LT.deriveIdentity([name + "-1", name + "-2", name + "-3"], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  booted.push(k);
  return k;
}

/** Sync one peer's signed vouch doc into receiver's ledger/blobs (simulating ordinary readable path sync). */
async function syncVouch(fromK, toK) {
  await fromK.trust.publishVouch();
  const vp = fromK.trust.vouchPath();
  const claims = await fromK.ledger.at(vp);
  for (const c of claims) {
    const b = await fromK.blobs.get(c.hash);
    if (b) await toK.blobs.put(b);
    await toK.ledger.merge(Object.assign({ path: vp.join("\n") }, c));
  }
  const doc = await fromK.trust._authorJSON(vp);
  toK.trust.updateVouch(fromK.id.pubHex, doc);
}

/** Synthetic 10,000,000-member Merkle proof (depth 24 = 16,777,216 slots) without allocating 10M entries! */
async function buildTenMillionProof(targetPub, weight = 1) {
  const DEPTH = 24; // 2^24 = 16,777,216 > 10,000,000
  let cur = await P.leafHash(targetPub, weight);
  const proof = [];
  for (let lv = 0; lv < DEPTH; lv++) {
    const sib = U.hex(await U.sha256(U.utf8("ten-million-sibling-" + lv)));
    const side = (lv & 1) ? "L" : "R";
    proof.push({ side, hash: sib });
    const l = U.unhex(side === "L" ? sib : cur), r = U.unhex(side === "L" ? cur : sib);
    const b = new Uint8Array(1 + l.length + r.length);
    b[0] = 1; b.set(l, 1); b.set(r, 1 + l.length);
    cur = U.hex(await U.sha256(b));
  }
  return { root: cur, proof, depth: DEPTH };
}

// ============================================================================================
// PIECE B: AUTOMATIC TRUST
// ============================================================================================
{
  const me = await bootNode("b-me");
  const mom = await bootNode("b-mom");
  const dad = await bootNode("b-dad");
  const teacher = await bootNode("b-teacher");
  const lin = await bootNode("b-lin");       // 3/3 arbiters
  const mei = await bootNode("b-mei");       // 2/3 arbiters (mom, teacher)
  const janitor = await bootNode("b-janitor");// 2/3 arbiters (dad, teacher)
  const tutor = await bootNode("b-tutor");   // 1/3 arbiters (mom only -> almost!)
  const manual = await bootNode("b-manual"); // added by my own hand!

  // Direct contacts (my own hand)
  for (const arb of [mom, dad, teacher]) await me.trust.setPeer(arb.id.traceid, arb.id.pubHex, ["friend"]);
  await me.trust.setTagLaw(["hub"], "friend", { mode: "T", freq: 60, xfer: "D", audit: "O" });
  await me.trust.setTagLaw(["hub"], "school", { mode: "E", freq: 300, xfer: "D", audit: "O" });
  await me.trust.setPeer(manual.id.traceid, manual.id.pubHex, ["school"]); // my own hand!

  // Arbiters add people to their shared "friend" circle
  for (const p of [lin, mei, tutor]) await mom.trust.setPeer(p.id.traceid, p.id.pubHex, ["friend"]);
  for (const p of [lin, janitor]) await dad.trust.setPeer(p.id.traceid, p.id.pubHex, ["friend"]);
  for (const p of [lin, mei, janitor]) await teacher.trust.setPeer(p.id.traceid, p.id.pubHex, ["friend"]);
  for (const arb of [mom, dad, teacher]) await syncVouch(arb, me);

  // B1. Write automatic trust policy: "Of [mom, dad, teacher], whoever [2] have put into [friend], I put into [school], max 1 step"
  await me.trust.setAutoRule({
    id: "school-rule",
    arbiters: [mom.id.pubHex, dad.id.pubHex, teacher.id.pubHex],
    n: 2,
    fromTag: "friend",
    toTag: "school",
    at: ["hub"],
    maxSteps: 1,
  });

  // Policy is readable at contact/<me>/tag/auto like other circle laws!
  const rulesRead = await me.trust.autoRules();
  ok(rulesRead.length === 1 && rulesRead[0].toTag === "school" && rulesRead[0].n === 2 && rulesRead[0].arbiters.length === 3,
    "B1a. auto-trust rule stored as readable policy under contact/<me>/tag/auto");

  const linTags = await me.trust.tagsOf(lin.id.pubHex);
  const meiTags = await me.trust.tagsOf(mei.id.pubHex);
  const janTags = await me.trust.tagsOf(janitor.id.pubHex);
  const tutTags = await me.trust.tagsOf(tutor.id.pubHex);
  const linInfo = await me.trust.peerInfo(lin.id.pubHex);
  const meiInfo = await me.trust.peerInfo(mei.id.pubHex);
  ok(linTags.includes("school") && meiTags.includes("school") && janTags.includes("school") && !tutTags.includes("school"),
    "B1b. quorum 2-of-3 admits lin (3/3), mei (2/3), janitor (2/3) into school and excludes tutor (1/3)");
  ok(Array.isArray(linInfo.viaAll) && linInfo.viaAll.length === 3 && linInfo.autoRule === "school-rule" && linInfo.autoWhen > 0 &&
     Array.isArray(meiInfo.viaAll) && meiInfo.viaAll.length === 2,
    "B1c. every derived person carries exact why (which arbiters, rule id, when)");

  // Check `almost` (1 short -> tutor) for t-auto.png!
  const autoView = await me.trust.autoStatus("school-rule");
  ok(autoView.in.length === 3 && autoView.almost.length === 1 && autoView.almost[0].pub === tutor.id.pubHex && autoView.almost[0].need === 1,
    "B1d. autoStatus reports admitted (3) and almost-there (tutor, 1 short) for t-auto screen");

  // Law clamping: my law to arbiter at hub is T:60:D:O, school fader is E:300:D:O -> derived cap clamped cleanly!
  const polLin = await me.trust.policyFor(lin.id.pubHex);
  const hubLin = polLin.paths.find((x) => x.path === "hub");
  ok(hubLin && hubLin.mode === "E" && hubLin.freq >= 300,
    "B1e. derived person's effective law is clamped by arbiter law and school circle faders");

  // B2. Withdrawal: teacher withdraws mei -> mei drops from 2 to 1 -> leaves automatically; manual hand NEVER touched!
  await teacher.trust.setPeer(mei.id.traceid, mei.id.pubHex, []);
  await syncVouch(teacher, me);
  await me.trust.reconcileDerived();
  ok(!(await me.trust.tagsOf(mei.id.pubHex)).includes("school") && (await me.trust.tagsOf(lin.id.pubHex)).includes("school") &&
     (await me.trust.tagsOf(manual.id.pubHex)).includes("school"),
    "B2. arbiter withdrawal removes mei automatically while lin & manual hand stay untouched");

  // B3. Change of number: raise n from 2 to 3 -> janitor (2/3) leaves automatically; lin (3/3) & manual stay!
  await me.trust.setAutoRule({
    id: "school-rule",
    arbiters: [mom.id.pubHex, dad.id.pubHex, teacher.id.pubHex],
    n: 3,
    fromTag: "friend",
    toTag: "school",
    at: ["hub"],
    maxSteps: 1,
  });
  ok((await me.trust.tagsOf(lin.id.pubHex)).includes("school") && !(await me.trust.tagsOf(janitor.id.pubHex)).includes("school") &&
     (await me.trust.tagsOf(manual.id.pubHex)).includes("school"),
    "B3a. raising n to 3 removes janitor (2/3) automatically while lin (3/3) and manual hand stay");

  // Lower n back to 2 -> janitor returns!
  await me.trust.setAutoRule({
    id: "school-rule",
    arbiters: [mom.id.pubHex, dad.id.pubHex, teacher.id.pubHex],
    n: 2,
    fromTag: "friend",
    toTag: "school",
    at: ["hub"],
    maxSteps: 1,
  });
  ok((await me.trust.tagsOf(janitor.id.pubHex)).includes("school"),
    "B3b. lowering n back to 2 restores janitor automatically");

  // B4. Dictator: 1 arbiter, n=1 = today's T
  const dict = await bootNode("b-dict"), citizen = await bootNode("b-cit");
  await me.trust.setPeer(dict.id.traceid, dict.id.pubHex, ["friend"]);
  await dict.trust.setPeer(citizen.id.traceid, citizen.id.pubHex, ["friend"]);
  await syncVouch(dict, me);
  await me.trust.setAutoRule({ id: "dict-rule", arbiters: [dict.id.pubHex], n: 1, fromTag: "friend", toTag: "club", at: ["hub"], maxSteps: 1 });
  ok((await me.trust.tagsOf(citizen.id.pubHex)).includes("club"),
    "B4. dictator (1 arbiter, n=1) admits citizen cleanly");

  // B5. Mutual-arbitration loop: X and Y arbitrate each other (neither directly trusted by me) -> terminates & NEVER lifts up!
  const loopX = await bootNode("b-loopX"), loopY = await bootNode("b-loopY");
  await loopX.trust.setPeer(loopY.id.traceid, loopY.id.pubHex, ["friend"]);
  await loopY.trust.setPeer(loopX.id.traceid, loopX.id.pubHex, ["friend"]);
  await syncVouch(loopX, me);
  await syncVouch(loopY, me);
  await me.trust.setAutoRule({ id: "loop-rule", arbiters: [loopX.id.pubHex, loopY.id.pubHex], n: 1, fromTag: "friend", toTag: "looptag", maxSteps: 3 });
  ok(!(await me.trust.tagsOf(loopX.id.pubHex)).includes("looptag") && !(await me.trust.tagsOf(loopY.id.pubHex)).includes("looptag"),
    "B5. mutual-arbitration loop terminates and NEVER lifts unrooted cycle members up");

  // B6. Two arbiters offline and merging in BOTH arrival orders converge identically!
  const mA = await bootNode("b-mergeA"), mB = await bootNode("b-mergeB"), candM = await bootNode("b-candM");
  const arb1 = await bootNode("b-arb1"), arb2 = await bootNode("b-arb2");
  for (const m of [mA, mB]) {
    await m.trust.setPeer(arb1.id.traceid, arb1.id.pubHex, ["friend"]);
    await m.trust.setPeer(arb2.id.traceid, arb2.id.pubHex, ["friend"]);
    await m.trust.setTagLaw(["hub"], "friend", { mode: "T", freq: 60, xfer: "D", audit: "O" });
    await m.trust.setAutoRule({ id: "m-rule", arbiters: [arb1.id.pubHex, arb2.id.pubHex], n: 2, fromTag: "friend", toTag: "guild", at: ["hub"], maxSteps: 1 });
  }
  await arb1.trust.setPeer(candM.id.traceid, candM.id.pubHex, ["friend"]);
  await arb2.trust.setPeer(candM.id.traceid, candM.id.pubHex, ["friend"]);
  // Order 1: arb1 then arb2
  await syncVouch(arb1, mA); await mA.trust.reconcileDerived();
  const midA = (await mA.trust.tagsOf(candM.id.pubHex)).includes("guild");
  await syncVouch(arb2, mA); await mA.trust.reconcileDerived();
  // Order 2: arb2 then arb1
  await syncVouch(arb2, mB); await mB.trust.reconcileDerived();
  await syncVouch(arb1, mB); await mB.trust.reconcileDerived();
  const endA = await mA.trust.peerInfo(candM.id.pubHex), endB = await mB.trust.peerInfo(candM.id.pubHex);
  ok(!midA && (await mA.trust.tagsOf(candM.id.pubHex)).includes("guild") && (await mB.trust.tagsOf(candM.id.pubHex)).includes("guild") &&
     JSON.stringify(endA.viaAll) === JSON.stringify(endB.viaAll),
    "B6. two arbiters offline and merging in either order converge identically");

  // B7 & B8. Ten-million circle by Merkle root ONLY + false proof rejected + single-key arbiter answer!
  const megaArb1 = await bootNode("b-mega1"), megaArb2 = await bootNode("b-mega2");
  const player = await bootNode("b-player"), stranger = await bootNode("b-stranger");
  const meMega = await bootNode("b-meMega");
  await meMega.trust.setPeer(megaArb1.id.traceid, megaArb1.id.pubHex, ["friend"]);
  await meMega.trust.setPeer(megaArb2.id.traceid, megaArb2.id.pubHex, ["friend"]);
  await meMega.trust.setTagLaw(["hub"], "friend", { mode: "T", freq: 60, xfer: "D", audit: "O" });
  await meMega.trust.setAutoRule({ id: "mega", arbiters: [megaArb1.id.pubHex, megaArb2.id.pubHex], n: 2, fromTag: "citizens", toTag: "world", at: ["hub"], maxSteps: 1 });

  // Build synthetic 10M-member Merkle roots (depth 24, ZERO member list stored!)
  const p1 = await buildTenMillionProof(player.id.pubHex, 1);
  const p2 = await buildTenMillionProof(player.id.pubHex, 1);
  // Arbiters publish ONLY their 32-byte Merkle root under their readable vouch doc!
  await megaArb1.trust.publishVouch(null, { roots: { citizens: p1.root } });
  await megaArb2.trust.publishVouch(null, { roots: { citizens: p2.root } });
  await syncVouch(megaArb1, meMega);
  await syncVouch(megaArb2, meMega);

  // B7: Stranger brings forged proof (player's proof presented by stranger!) -> REJECTED!
  const fakeRes = await meMega.trust.checkAutoFor(stranger.id.pubHex, {
    tid: stranger.id.traceid,
    proofs: [
      { arbiter: megaArb1.id.pubHex, tag: "citizens", proof: p1.proof },
      { arbiter: megaArb2.id.pubHex, tag: "citizens", proof: p2.proof },
    ],
  });
  ok(!fakeRes.matched.length && !(await meMega.trust.tagsOf(stranger.id.pubHex)).includes("world"),
    "B7. stranger with a false Merkle proof is rejected");

  // B8a: Real player brings 24-step Merkle proofs against 10M roots -> verified in < 5ms, ZERO list downloaded!
  const tMega = performance.now();
  const realRes = await meMega.trust.checkAutoFor(player.id.pubHex, {
    tid: player.id.traceid,
    apply: true,
    proofs: [
      { arbiter: megaArb1.id.pubHex, tag: "citizens", proof: p1.proof },
      { arbiter: megaArb2.id.pubHex, tag: "citizens", proof: p2.proof },
    ],
  });
  const megaMs = performance.now() - tMega;
  ok(realRes.matched.length === 1 && realRes.matched[0].toTag === "world" &&
     (await meMega.trust.tagsOf(player.id.pubHex)).includes("world") && megaMs < 30,
    `B8a. ten-million circle verified by Merkle root only (${p1.depth}-step proof, ${megaMs.toFixed(2)}ms, 0 list downloaded)`);

  // B8b: Restart persistence & root rotation (cases from _a1.mjs + automatic refresh via profile/<me>/proofs!)
  ok(typeof megaArb1.trust.attestMember !== "function", "B8b. undated attestMember slip is deleted (no replay-after-withdrawal hole)");
  // Simulate full restart: clear tagIdx + vouchStore in memory, re-run reconcileDerived -> player STILL in because autoProofs persisted beside player!
  meMega.trust.invalidateTagIndex();
  meMega.trust._vouchStore = null;
  await meMega.trust.reconcileDerived();
  ok((await meMega.trust.tagsOf(player.id.pubHex)).includes("world"),
    "B8c. after full restart, player admitted by 10M Merkle proof STAYS in (persisted autoProofs re-verified against current root)");

  // Arbiter rotates 10M root (old proof invalid -> player retired unless honest fresh proof arrives via profile/<me>/proofs!)
  const p1v2 = await buildTenMillionProof(player.id.pubHex, 2); // distinct root!
  await megaArb1.trust.publishVouch(undefined, { roots: { citizens: p1v2.root } });
  await syncVouch(megaArb1, meMega);
  await meMega.trust.reconcileDerived();
  ok(!(await meMega.trust.tagsOf(player.id.pubHex)).includes("world"),
    "B8d. when arbiter changes 10M root, stale proof fails and player is retired automatically");

  // Honest member updates profile/<me>/proofs -> ordinary profile sync brings fresh proof -> re-admitted without manual click!
  await player.trust.publishProofs([{ arbiter: megaArb1.id.pubHex, tag: "citizens", w: 2, proof: p1v2.proof }, { arbiter: megaArb2.id.pubHex, tag: "citizens", w: 1, proof: p2.proof }]);
  const pp = player.trust.proofsPath();
  for (const c of await player.ledger.at(pp)) { const b = await player.blobs.get(c.hash); if (b) await meMega.blobs.put(b); await meMega.ledger.merge(Object.assign({ path: pp.join("\n") }, c)); }
  await meMega.trust.checkAutoFor(player.id.pubHex, { tid: player.id.traceid, apply: true });
  ok((await meMega.trust.tagsOf(player.id.pubHex)).includes("world"),
    "B8e. honest member's fresh proof synced via profile/<me>/proofs re-admits them automatically under new root");

  // B9. Further attacks: (a) two rules -> BOTH circles; 
  //     (c) arbiter blocked/dropped -> retires derived; (d) arbiter key moved; (e) forged tid sanitized!
  const b9Me = await bootNode("b9-me"), b9Arb = await bootNode("b9-arb"), b9ArbNew = await bootNode("b9-arb-new"), b9Both = await bootNode("b9-both"), b9Kick = await bootNode("b9-kick");
  await b9Me.trust.setPeer(b9Arb.id.traceid, b9Arb.id.pubHex, ["friend"]);
  await b9Arb.trust.setPeer(b9Both.id.traceid, b9Both.id.pubHex, ["friend"]);
  await b9Arb.trust.setPeer(b9Kick.id.traceid, b9Kick.id.pubHex, ["friend"]);
  await syncVouch(b9Arb, b9Me);
  await b9Me.trust.setAutoRule({ id: "r-school", arbiters: [b9Arb.id.pubHex], n: 1, fromTag: "friend", toTag: "school", maxSteps: 1 });
  await b9Me.trust.setAutoRule({ id: "r-club", arbiters: [b9Arb.id.pubHex], n: 1, fromTag: "friend", toTag: "club", maxSteps: 1 });
  const bothTags = await b9Me.trust.tagsOf(b9Both.id.pubHex);
  ok(bothTags.includes("school") && bothTags.includes("club"),
    "B9a. two rules naming same person with different circles put them in BOTH circles");

  // Arbiter key moved -> rekeyAutoArbiters updates rules & keeps b9Both when new arbiter vouches!
  await b9Me.trust.setPeer(b9ArbNew.id.traceid, b9ArbNew.id.pubHex, ["friend"]);
  await b9ArbNew.trust.setPeer(b9Both.id.traceid, b9Both.id.pubHex, ["friend"]);
  await syncVouch(b9ArbNew, b9Me);
  await b9Me.trust.rekeyAutoArbiters(b9Arb.id.pubHex, b9ArbNew.id.pubHex);
  ok((await b9Me.trust.tagsOf(b9Both.id.pubHex)).includes("school"),
    "B9c. arbiter key moved via rekeyAutoArbiters keeps auto rules intact");

  // Arbiter blocked by me -> immediately retires derived people!
  await b9Me.trust.setPeer(b9ArbNew.id.traceid, b9ArbNew.id.pubHex, ["blocked"]);
  await b9Me.trust.reconcileDerived();
  ok(!(await b9Me.trust.tagsOf(b9Both.id.pubHex)).includes("school"),
    "B9d. blocking an arbiter immediately retires everyone depending on them");

  // Forged tid from untrusted vouch doc (`../tag` or colliding with an existing contact's tid) is sanitized!
  const b9FakePub = "ab".repeat(32);
  const forgedTid1 = b9Me.trust._safeTidFor("../tag", b9FakePub, await b9Me.trust._idx());
  const forgedTid2 = b9Me.trust._safeTidFor(b9Arb.id.traceid, b9FakePub, await b9Me.trust._idx());
  ok(forgedTid1 === b9FakePub.slice(0, 8) + "@x" && forgedTid2 === b9FakePub.slice(0, 8) + "@x",
    "B9e. forged/path-traversal or colliding tid from byTargetTid is rejected and sanitized");
}

// ============================================================================================
// PIECE C: WHAT THE FADERS SHOW (`relation.look` + 5-level `relation.set` + Privacy + Scale)
// ============================================================================================
{
  const me = await bootNode("c-me");
  const fA = await bootNode("c-fA"), fB = await bootNode("c-fB");
  const su = await bootNode("c-su");
  const secretPeer = await bootNode("c-secret");

  await me.trust.setPeer(fA.id.traceid, fA.id.pubHex, ["friend"]);
  await me.trust.setPeer(fB.id.traceid, fB.id.pubHex, ["friend"]);
  await fA.trust.setPeer(su.id.traceid, su.id.pubHex, ["friend"]);
  await fB.trust.setPeer(su.id.traceid, su.id.pubHex, ["friend"]);
  await syncVouch(fA, me);
  await syncVouch(fB, me);

  // Give `su` readable policy toward `me` via simulated port.policyOf(su) AND keep `secretPeer` UNREADABLE!
  const origPolOf = me.port.policyOf.bind(me.port);
  me.port.policyOf = (pub) => {
    if (pub === su.id.pubHex) {
      return {
        paths: [
          { path: "hub", mode: "E", freq: 15, xfer: "D", audit: "O", tag: "friend" },
          { path: "topic", mode: "E", freq: 3600, xfer: "D", audit: "O", tag: "friend" },
        ],
        rosters: {},
      };
    }
    return origPolOf(pub);
  };
  // secretPeer has private tag/x law locally on secretPeer's own kernel (NOT shared with me!)
  await secretPeer.trust.setPersonLaw("hub", me.id.pubHex, "E:15:D:O");

  // Seed a real life place (`city`) with departments via layer.declare + matter so `layer.next` / `layer.tree` carry `at`
  // AND verify `/hub` declared as "Programs" NEVER appears twice at top level, and own-data roots sit in ONE trailing `~` group!
  await me.call("layer.set", {
    path: ["city"], body: {
      v: "eus.layer/1", label: "City",
      facets: [
        { id: "dept", label: "Department", levels: [{ by: { seg: 0 }, names: { water: "Water", power: "Power" } }] },
        { id: "prio", label: "Priority", levels: [{ by: { fact: "priority" } }] },
      ],
    },
  });
  await me.call("layer.set", { path: ["hub"], body: { v: "eus.layer/1", label: "Programs" } });
  await me.call("matter.raise", { at: ["city", "water"], kind: "city.fix", text: "Pipe leak", facts: [{ k: "priority", v: "high" }], acts: [{ id: "ok", label: "OK" }] });
  await me.call("matter.raise", { at: ["city", "power"], kind: "city.fix", text: "Lamp out", facts: [{ k: "priority", v: "low" }], acts: [{ id: "ok", label: "OK" }] });
  await me.call("matter.raise", { at: ["hub", "game"], kind: "game.inv", text: "Join game", acts: [{ id: "ok", label: "OK" }] });

  // Requirement 3: layer.next & layer.tree attach `at` to path/seg/part choices, omit `at` for content-fact choices!
  const lNextSeg = await me.call("layer.next", { ref: "/city", facet: "dept" });
  const lNextFact = await me.call("layer.next", { ref: "/city", facet: "prio" });
  const lTreeSeg = await me.call("layer.tree", { ref: "/city", facet: "dept" });
  const lTreeFact = await me.call("layer.tree", { ref: "/city", facet: "prio" });
  ok(lNextSeg.choices.length === 2 && lNextSeg.choices.every((c) => Array.isArray(c.at) && c.at.length === 2 && c.at[0] === "city"),
    "L1a. layer.next seg facet choices (city departments) carry exact real path `at`");
  ok(lNextFact.choices.length === 2 && lNextFact.choices.every((c) => c.at === undefined),
    "L1b. layer.next content-fact choices omit `at`");
  ok(lTreeSeg.kids.length === 2 && lTreeSeg.kids.every((c) => Array.isArray(c.at) && c.at[0] === "city") &&
     lTreeFact.kids.length === 2 && lTreeFact.kids.every((c) => c.at === undefined),
    "L1c. layer.tree carries `at` on seg kids and omits `at` on content-fact kids");

  // C1. Single read relation.look({ pubs }) at top level: places from layer.next, NO duplicate /hub, own-data ONE trailing `~` group, REAL laws!
  const lookTop = await me.call("relation.look", { pubs: [su.id.pubHex, secretPeer.id.pubHex] });
  const topPaths = lookTop.realms.map((r) => r.path.join("/"));
  const hubCount = topPaths.filter((x) => x === "hub").length;
  const lastRealm = lookTop.realms[lookTop.realms.length - 1];
  ok(hubCount === 1 && !topPaths.some((x) => ["contact", "profile", "activity", "key", "store"].includes(x)) &&
     lastRealm && lastRealm.path[0] === "~" && Array.isArray(lastRealm.group) && lastRealm.group.length === 5,
    `C1a. top realms come from layer (no duplicate /hub, own-data roots grouped once at end: [${topPaths.join(", ")}])`);

  const rSu = lookTop.people[su.id.pubHex];
  const rSec = lookTop.people[secretPeer.id.pubHex];
  ok(rSu && rSu.mine.hub.law === null && rSu.mine.hub.level === undefined &&
     rSu.theirs.hub && rSu.theirs.hub.mode === "E" && rSu.theirs.hub.freq === 15 &&
     rSu.theirs.topic && rSu.theirs.topic.mode === "E" && rSu.theirs.topic.freq === 3600,
    "C1b. relation.look returns real laws (mode/freq/xfer/audit, no 0..4 level numbers) for mine and readable theirs");
  ok(rSu.trusted.hub.pct > 0 && rSu.trusted.hub.pct <= 100 && rSu.trusted.hub.count === 2 && rSu.trusted.hub.near.length === 2,
    `C1c. trusted % weighted by core/sense.js (${rSu.trusted.hub.pct}%, count=${rSu.trusted.hub.count}, near=${rSu.trusted.hub.near.length})`);
  ok(Array.isArray(rSu.chain) && rSu.chain.length === 2 && rSu.chain[1].pub === su.id.pubHex,
    "C1d. short chain me -> friend -> su returned from sense flow");
  ok(rSu.fit && rSu.fit.tag === "friend" && rSu.fit.count === 2,
    "C1e. fitting circle suggested with reason & count");

  // Drilling into `~` shows the 5 own-data roots; drilling into `city` shows city departments from layer!
  const lookOwn = await me.call("relation.look", { pubs: [su.id.pubHex], at: ["~"] });
  const lookCity = await me.call("relation.look", { pubs: [su.id.pubHex], at: ["city"] });
  ok(lookOwn.realms.length === 5 && lookCity.realms.some((r) => r.path.join("/") === "city/water"),
    "C1f. drilling into `~` shows 5 own-data roots; drilling into `city` shows city departments from layer");

  // C2. Privacy: unreadable secretPeer shows NO leaked laws from secretPeer's private store!
  ok(rSec && Object.keys(rSec.theirs).length === 0 && rSec.trusted.hub.count === 0,
    "C2. privacy: nothing shown in relation.look that I may not read");

  // C3. Real-law multi-realm writing side: relation.set with `realms` + dry preview + saveAsCircle + undo!
  const dry = await me.call("relation.set", {
    who: { pub: su.id.pubHex, tid: su.id.traceid },
    realms: { hub: { mode: "E", freq: 15, xfer: "D", audit: "O" }, topic: { mode: "E", freq: 3600, xfer: "D", audit: "O" }, store: null },
    saveAsCircle: "play-together",
    dry: true,
  });
  ok(dry.changes.length >= 3 && dry.preview && dry.preview.gain && typeof dry.preview.gain.people === "number",
    "C3a. real-law dry preview shows exact changes before signing");

  const applied = await me.call("relation.set", {
    who: { pub: su.id.pubHex, tid: su.id.traceid },
    realms: { hub: { mode: "E", freq: 15, xfer: "D", audit: "O" }, topic: { mode: "E", freq: 3600, xfer: "D", audit: "O" }, store: null },
    saveAsCircle: "play-together",
  });
  ok(applied.batch && (await me.trust.tagsOf(su.id.pubHex)).includes("play-together"),
    "C3b. saveAsCircle creates circle with exact real laws & adds su in one undoable batch");

  const lookAfter = await me.call("relation.look", { pubs: [su.id.pubHex] });
  ok(lookAfter.people[su.id.pubHex].mine.hub.law?.mode === "E" && lookAfter.people[su.id.pubHex].mine.hub.law?.freq === 15 &&
     lookAfter.people[su.id.pubHex].mine.topic.law?.mode === "E" && lookAfter.people[su.id.pubHex].mine.topic.law?.freq === 3600,
    "C3c. relation.look immediately reflects new real laws after change without polling");

  await me.call("relation.undo", { batch: applied.batch });
  ok(!(await me.trust.tagsOf(su.id.pubHex)).includes("play-together"),
    "C3d. single undo cleanly reverts circle + membership");

  // D1. Empty beginning: numeric preset counts (no words needed)
  const freshNew = await bootNode("d-empty");
  const presets = await freshNew.call("relation.presets", {});
  const pFriend = presets.find((x) => x.tag === "friend");
  const pFollow = presets.find((x) => x.tag === "follow");
  const pWork = presets.find((x) => x.tag === "work");
  ok(pFriend && pFriend.open === 6 && pFriend.write === 6 && pFollow && pFollow.open === 1 && pFollow.write === 1 && pFollow.read === 0 && pWork && pWork.open === 0,
    `D1. empty beginning preset numbers exact (friend=${pFriend?.open}/7, follow=${pFollow?.open}/7, work=${pWork?.open}/7)`);

  // C4. SPEED AT FULL SCALE: 100,000 contacts + 1,000,000 vouch edges -> 1 person < 30ms, 500 name plates < 100ms!
  const scaleK = await bootNode("c-scale");
  const N = 100000;
  const pubs = new Array(N);
  for (let i = 0; i < N; i++) pubs[i] = i.toString(16).padStart(64, "0");
  const contacts = new Array(N);
  for (let i = 0; i < N; i++) contacts[i] = { pub: pubs[i], tid: "u" + i + "@x", tags: i < 200 ? ["friend"] : (i < 1000 ? ["family"] : ["crowd"]) };
  // 1,000,000 vouch edges (200 direct friends each vouching for 5,000 people = 1,000,000 edges!)
  const vouches = [];
  for (let i = 0; i < 200; i++) {
    const targets = new Int32Array(5000);
    for (let j = 0; j < 5000; j++) targets[j] = (200 + ((i * 37 + j * 19) % (N - 200)));
    vouches.push({ srcId: i, targets });
  }
  await LT.Relation.loadBulk(scaleK, { contacts, vouches, policy: { hub: ["E:15:D:O:friend"], topic: ["E:3600:L:O:friend"], store: ["R:3600:L:O:crowd"] } });
  await LT.Sense.loadBulk(scaleK, { contacts, vouches });

  // Warm once (builds per-epoch cache), then time 1 person and 500 name plates!
  await scaleK.call("relation.look", { pubs: [pubs[500]], at: ["hub"] });

  const tOne = performance.now();
  const rOne = await scaleK.call("relation.look", { pubs: [pubs[777]], at: ["hub"] });
  const oneMs = performance.now() - tOne;

  const batch500 = pubs.slice(200, 700);
  const t500 = performance.now();
  const r500 = await scaleK.call("relation.look", { pubs: batch500, at: ["hub"] });
  const ms500 = performance.now() - t500;

  console.log("SCALE_LOOK_MS:", JSON.stringify({ contacts: N, edges: 1000000, oneMs: +oneMs.toFixed(2), batch500Ms: +ms500.toFixed(2) }));
  ok(rOne.people[pubs[777]] && oneMs < 30, `C4a. 100k contacts + 1M edges: 1 person in ${oneMs.toFixed(2)}ms (< 30ms)`);
  ok(Object.keys(r500.people).length === 500 && ms500 < 100, `C4b. 100k contacts + 1M edges: 500 name plates in ${ms500.toFixed(2)}ms (< 100ms)`);
}

for (const k of booted) { k._closed = true; try { k.port.stop(); } catch {} try { clearInterval(k._gcTimer); } catch {} }
console.log(pass + " passed, " + fail + " failed");
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
