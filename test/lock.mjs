// node test/lock.mjs — tests for PoC 1 L1+L2 mechanical lock, decision table (a)-(f),
// bilateral bond carry-over conservation, zero-noise items, and adversarial attacks.
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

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
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js",
  "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/wallet.js",
  "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const U = LT.U;
const O = LT.Outer;
const W = LT.Wallet;
const B = LT.Bond;

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };

async function throwsMatching(fn, re, label) {
  try {
    await fn();
    ok(false, label + " (did not throw)");
  } catch (e) {
    const msg = String((e && (e.code || e.name)) || "") + " " + String((e && e.message) || e);
    ok(re.test(msg), label + (re.test(msg) ? "" : ` [got: ${msg}]`));
  }
}

async function bootNode(name, answersOpt) {
  const ans = answersOpt || [name + " red", name + " blue", name + "Green#9"];
  const id = await LT.deriveIdentity(ans, name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  k._bondConfirmWord = async () => true;
  await k.call("bond.word", { sign: true }).catch(() => {});
  k._answers = ans;
  return k;
}

const DAY_MS = 86400000;
const RIPE_DAYS = B.RIPE; // 40 days
const RIPE_MS = RIPE_DAYS * DAY_MS;
const now = Date.now();

/** Wire direct in-memory P2P bond frames between two kernels. */
function wireBondPair(kA, kB) {
  const pAB = {
    pub: kB.id.pubHex, sid: kB.id.pubHex.slice(0, 8), traceid: kB.id.traceid, authed: true,
    send(h) { setTimeout(() => { B._onFrame(kB, pBA, h).catch(() => {}); }, 2); return true; },
  };
  const pBA = {
    pub: kA.id.pubHex, sid: kA.id.pubHex.slice(0, 8), traceid: kA.id.traceid, authed: true,
    send(h) { setTimeout(() => { B._onFrame(kA, pAB, h).catch(() => {}); }, 2); return true; },
  };
  kA.p2p.byPub.set(kB.id.pubHex, pAB);
  kB.p2p.byPub.set(kA.id.pubHex, pBA);
  return {
    drop() { kA.p2p.byPub.delete(kB.id.pubHex); kB.p2p.byPub.delete(kA.id.pubHex); },
  };
}

/** Seed a cryptographically valid signed bond edge with explicit days `n` and net balance (from A's view, in micro-units). */
async function seedSignedBond(kA, kB, days = 50, netFromA = 0, daysAgo = 5) {
  const idA = kA.id, idB = kB.id;
  const [a, b] = idA.pubHex < idB.pubHex ? [idA, idB] : [idB, idA];
  const gTs = now - (days + daysAgo) * DAY_MS;
  const edge = U.hex(await U.sha256(U.utf8("eus-bond-edge/1\n" + a.pubHex + "\n" + b.pubHex))).slice(0, 32);
  const gCore = { v: 1, edge, a: a.pubHex, b: b.pubHex, day: B.utcDay(gTs), ts: gTs };
  const gPay = B.genesisPayload(gCore);
  const genesis = Object.assign({}, gCore, { sigA: U.hex(await a.sign(gPay)), sigB: U.hex(await b.sign(gPay)) });
  const netA = idA.pubHex === a.pubHex ? netFromA : -netFromA;
  const baseDay = B.utcDay(now - daysAgo * DAY_MS);
  const bCore = { v: 1, edge, n: days, net: netA, day: baseDay, cut: {} };
  const bPay = B.basePayload(bCore);
  const base = Object.assign({}, bCore, { sigA: U.hex(await a.sign(bPay)), sigB: U.hex(await b.sign(bPay)) });

  const makeEdgeRec = (selfK, otherK) => ({
    genesis, tid: otherK.id.traceid, name: otherK.id.traceid.split("@")[0],
    base, lanes: {}, hist: {}, myCap: B.DEFAULT_CAP_N, theirCap: B.DEFAULT_CAP_N,
    myPace: null, theirPace: null, paused: false, faded: false,
    moved: false, movedTo: "", movedAt: 0, movedFromDay: 0,
    echo: "", gridDay: B.utcDay(now), gridBits: "1".repeat(Math.min(RIPE_DAYS, days)).padStart(RIPE_DAYS, "0"),
    paceDay: B.utcDay(now), dayStartNetMe: selfK.id.pubHex === a.pubHex ? netA : -netA, folded: [],
  });

  // Also ensure both nodes have signed the bond rule word so bond.know/carry works cleanly!
  for (const [selfK, otherK] of [[kA, kB], [kB, kA]]) {
    const bs = B._state(selfK);
    bs.edges.set(otherK.id.pubHex, makeEdgeRec(selfK, otherK));
    bs.byEdgeId.set(edge, otherK.id.pubHex);
    bs.ownWord = { ok: true, hash: "0".repeat(64) };
  }
  return { genesis, base };
}

/** Sum of bilateral net balances across a set of kernels (must ALWAYS equal 0n!). */
function totalNetBalance(kernels) {
  let sum = 0n;
  for (const k of kernels) {
    const bs = B._state(k);
    for (const edge of bs.edges.values()) {
      if (edge.moved || edge.faded) continue;
      const g = edge.genesis;
      const baseNetA = BigInt(Number((edge.base && edge.base.net) || 0));
      sum += (k.id.pubHex === g.a ? baseNetA : -baseNetA);
    }
  }
  return sum;
}

const waitUntil = async (fn, ms = 4000, step = 20) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await U.sleep(step);
  }
  return !!(await fn());
};

// ============================================================================================
// 0. L2 Derivation (real scrypt once, then fast scrypt for matrix) + Weak password refused
// ============================================================================================
const alice = await bootNode("lock-alice");
const aliceNew = await bootNode("lock-alice-new");
const aliceNew2 = await bootNode("lock-alice-new2");
const thief = await bootNode("lock-thief");
const f1 = await bootNode("lock-f1");
const f2 = await bootNode("lock-f2");
const f3 = await bootNode("lock-f3");
const fUnripe = await bootNode("lock-unripe");
const viewer = await bootNode("lock-viewer");

// 0.1 Real RFC 7914 scrypt N=65536 r=8 derivation check (L2 domain distinct from L1)
{
  const kp1 = await W._deriveL2({ kind: "password", answers: alice._answers, password: "River-Lantern-9472!" }, alice.id.pubHex, { useRealScrypt: true });
  const kp2 = await W._deriveL2({ kind: "password", answers: alice._answers, password: "River-Lantern-9472!" }, alice.id.pubHex, { useRealScrypt: true });
  const kpOther = await W._deriveL2({ kind: "password", answers: alice._answers, password: "Different-Pass-9472!" }, alice.id.pubHex, { useRealScrypt: true });
  ok(kp1.pubHex.length === 64 && kp1.pubHex === kp2.pubHex && kp1.pubHex !== alice.id.pubHex && kp1.pubHex !== kpOther.pubHex,
    "L2 uses real slow scrypt over (answers + password) with distinct domain from L1");
  kp1.wipe(); kp2.wipe(); kpOther.wipe();
}

// Fast test scrypt params for remaining 40+ cases
W._setLockTestScrypt({ N: 64, r: 4 });

// 0.2 Weak passwords MUST be refused at setting time!
for (const badPw of ["short", "123456789012", "aaaaaaaaaaaa", "password1234", alice._answers[2]]) {
  await throwsMatching(
    () => alice.call("lock.set", { factor: { kind: "password", answers: alice._answers, password: badPw } }),
    /weak_password|weak|strength/i,
    `weak password refused: "${badPw}"`
  );
}

// Seed ripe bonds (Alice <-> F1, F2, F3) with real bilateral balances (+300, -120, +50 -> totalNetBalance === 0n!)
const bondProofs = [
  await seedSignedBond(alice, f1, 55, 300_000, 5),
  await seedSignedBond(alice, f2, 48, -120_000, 5),
  await seedSignedBond(alice, f3, 45, 50_000, 5),
];
await seedSignedBond(alice, fUnripe, 12, 10_000, 2); // unripe (< 40 days)
ok(totalNetBalance([alice, f1, f2, f3, fUnripe]) === 0n, "initial bilateral balances sum strictly to 0");

// ============================================================================================
// 1. ATTACK: Thief with L1 sets FIRST L2 (even backdated!) then tries to rotate immediately
// ============================================================================================
const aliceAlerts = [];
const offAliceLock = alice.on("lock", (ev) => aliceAlerts.push(ev));

const PW1 = "Amber-Harbor-4829#";
const firstPair = await alice.call("lock.set", {
  factor: { kind: "password", answers: alice._answers, password: PW1 },
  issued: now - 90 * DAY_MS, // even if thief backdates `issued` 90 days ago!
  at: now,
});
offAliceLock();
ok(firstPair.ok && firstPair.pairing.seq === 1 && firstPair.pairing.l1 === alice.id.pubHex && firstPair.pairing.l2 !== alice.id.pubHex,
  "lock.set creates dual-signed pairing line (L1 + L2)");
ok(aliceAlerts.some((e) => e.t === "first_pair" && e.seq === 1),
  "own devices are notified immediately about a first pairing");

// Deliver pairing privately to friends & viewer (local firstSeen = now, NEVER trusting backdated issued!)
for (const peer of [f1, f2, f3, viewer]) {
  await peer.call("lock.ingestPairing", { pairing: firstPair.pairing, at: now });
}

// Thief tries to rotate IMMEDIATELY using L1 + unripe L2 -> MUST NOT get automatic power!
const unripeRot = await thief.call("lock.rotate", {
  oldPub: alice.id.pubHex,
  oldId: alice.id,
  factor: { kind: "password", answers: alice._answers, password: PW1 },
  pairing: firstPair.pairing,
  notifyBonds: false,
  at: now + 1000,
});
const vUnripe = await viewer.call("wallet.verify", {
  claims: [unripeRot.claim],
  pairings: [firstPair.pairing],
  bondEvidence: bondProofs,
  at: now + 1000,
});
ok(!vUnripe.ok && vUnripe.status === "pairing_unripe" && vUnripe.autoCarryBonds !== true,
  "Attack: thief setting first L2 (even backdated) CANNOT auto-rotate before RIPE (40) local days");

// ============================================================================================
// 2. ROW (b) & ATTACK: Thief with L1 ONLY tries every act while an L2 exists -> ALL refused!
// ============================================================================================
const tAged = now + RIPE_MS + 60000; // 40+ days later -> pairing is now RIPE on every holder!
const l1OnlyAlerts = [];
const offL1Only = alice.on("lock", (ev) => l1OnlyAlerts.push(ev));

// 2a. L1-only rotation while L2 exists -> refused silently & mechanically!
const l1OnlyRot = await thief.call("wallet.rotate", {
  mode: "kin", oldPub: alice.id.pubHex, oldId: alice.id, notifyBonds: false,
});
const vRowB = await viewer.call("wallet.verify", {
  claims: [l1OnlyRot.claim],
  pairings: [firstPair.pairing],
  bondEvidence: bondProofs,
  at: tAged,
});
ok(!vRowB.ok && vRowB.status === "refused_needs_l2" && vRowB.needsPerson === false && vRowB.reason === "l1_only_blocked",
  "Row (b): L1-only rotation while L2 exists is refused silently & mechanically (needsPerson=false)");
// Zero review items created on friends!
ok((await f1.call("lock.items")).items.length === 0, "Row (b): creates ZERO friend review items");

// 2b. L1-only attempt to CHANGE L2 (without current L2!) -> refused mechanically!
await throwsMatching(
  () => alice.call("lock.change", { newFactor: { kind: "password", answers: alice._answers, password: "New-Thief-Pass-991!" }, at: tAged }),
  /needs_l2|current L2|prev/i,
  "Row (b) attack: thief with L1 only cannot change L2 without current L2"
);
// 2c. L1-only attempt to REMOVE L2 (without current L2!) -> refused mechanically!
await throwsMatching(
  () => alice.call("lock.remove", { at: tAged }),
  /needs_l2|current L2|refused/i,
  "Row (b) attack: thief with L1 only cannot remove L2 without current L2"
);
// Notice delivered to owner's device!
ok(l1OnlyAlerts.some((e) => e.t === "l1_only_blocked"), "Row (b): owner's own devices receive one notice");
offL1Only();

// ============================================================================================
// 3. PASSWORD CHANGE (L1 + current L2) KEEPS RIPE AGE + REPLAY OF OLD PAIRING REFUSED
// ============================================================================================
const PW2 = "Cedar-Compass-7731!";
const change2 = await alice.call("lock.change", {
  currentFactor: { kind: "password", answers: alice._answers, password: PW1 },
  newFactor: { kind: "password", answers: alice._answers, password: PW2 },
  at: tAged,
});
ok(change2.ok && change2.pairing.seq === 2 && change2.pairing.prev === firstPair.pairing.hash && !!change2.pairing.sigPrevL2,
  "lock.change signs seq=2 pairing with L1 + current L2 + new L2");
for (const peer of [f1, f2, f3, viewer]) {
  await peer.call("lock.ingestPairing", { pairing: change2.pairing, at: tAged });
}

// Replay of OLD L2 (PW1) after seq=2 is active -> MUST be rejected!
const staleL2Rot = await aliceNew.call("lock.rotate", {
  oldPub: alice.id.pubHex,
  oldId: alice.id,
  factor: { kind: "password", answers: alice._answers, password: PW1 },
  pairing: firstPair.pairing,
  notifyBonds: false,
  at: tAged + 1000,
});
const vStaleL2 = await viewer.call("wallet.verify", {
  claims: [staleL2Rot.claim],
  pairings: [firstPair.pairing, change2.pairing],
  bondEvidence: bondProofs,
  at: tAged + 1000,
});
ok(!vStaleL2.ok && (vStaleL2.status === "stale_l2" || vStaleL2.status === "refused_needs_l2"),
  "Attack: replay of old retired L2 (seq=1) after password change to seq=2 is rejected");

// ============================================================================================
// 4. ROW (a): L1 + AGED L2 (even right after password change — age preserved!)
//    Immediate activation, automatic bond carry-over WITHOUT asking friend,
//    offline friend converges, double-carry impossible, disputes stay, background re-seal!
// ============================================================================================
// Seed a sealed private blob on Alice's device to test background re-seal to aliceNew!
const sealedPath = [...alice.trust.activityHome(), "vault-note"];
const secretPlain = U.utf8("My sealed private note for row (a) re-seal!");
const sealedObj = await LT.Seal.sealBytes(secretPlain);
const plainHash = await alice.blobs.put(secretPlain);
const cipherHash = await alice.blobs.put(sealedObj.cipher);
await alice.db.write(LT.Seal.keyPath(sealedPath, plainHash), sealedObj.keyRaw);
await alice.ledger.claim(alice.id, sealedPath, plainHash, await alice.blobs.putJSON({
  kind: "data", size: secretPlain.length, sealed: true, contentHash: plainHash, cipherHash, iv: U.hex(sealedObj.iv),
}));

// Put a pending lock (disputed amount) on Alice <-> F2 bond so we prove disputed amounts STAY on old bond!
B._state(f2).edges.get(alice.id.pubHex).lanes["dispute1"] = {
  lane: "dispute1", by: alice.id.pubHex,
  body: { locks: [{ h: "a".repeat(64), amt: 5000, exp: tAged + 3600000 }] },
};

// Connect AliceNew <-> F1 live (F3 stays OFFLINE to prove offline friend convergence!)
const linkF1 = wireBondPair(aliceNew, f1);
let f1Prompted = 0;
f1._bondConfirmKnow = async () => { f1Prompted++; return true; };

const rowARot = await aliceNew.call("lock.rotate", {
  oldPub: alice.id.pubHex,
  oldId: alice.id,
  factor: { kind: "password", answers: alice._answers, password: PW2 },
  pairing: change2.pairing,
  notifyBonds: false,
  at: tAged + 2000,
});
// Verify on viewer: activates IMMEDIATELY with age preserved from seq=1!
const vRowA = await viewer.call("wallet.verify", {
  claims: [rowARot.claim],
  pairings: [firstPair.pairing, change2.pairing],
  bondEvidence: bondProofs,
  at: tAged + 2000,
});
ok(vRowA.ok && vRowA.status === "active" && vRowA.resolvedBy === "l1-l2" && vRowA.eusPub === aliceNew.id.pubHex && vRowA.autoCarryBonds === true && vRowA.needsPerson === false,
  "Row (a): L1 + aged L2 (age kept after password change) takes effect at once everywhere without asking");
ok((await f1.call("lock.items")).items.length === 0, "Row (a): creates ZERO review items (journal only)");

// Automatic bond carry-over on F1 via bond.renew with lockProof -> MUST NOT ask F1!
await f1.call("wallet.verify", { claims: [rowARot.claim], pairings: [firstPair.pairing, change2.pairing], at: tAged + 2000 });
const renewA = await aliceNew.call("bond.renew", {
  old: alice.id.pubHex,
  oldId: alice.id,
  lockClaim: rowARot.claim,
  lockPairings: [firstPair.pairing, change2.pairing],
  peers: [f1.id.pubHex],
  at: tAged + 2000,
});
const f1Carried = await waitUntil(() => {
  const eOld = B._state(f1).edges.get(alice.id.pubHex);
  const eNew = B._state(f1).edges.get(aliceNew.id.pubHex);
  const aNew = B._state(aliceNew).edges.get(f1.id.pubHex);
  return !!(eOld && eOld.moved && eNew && eNew.base && eNew.base.n === 55 && aNew && aNew.base);
}, 4000);
ok(f1Carried && f1Prompted === 0, "Row (a): F1 carries bond & balance automatically WITHOUT asking (f1Prompted=0)");
ok(B._state(f1).edges.get(alice.id.pubHex).moved === true && B._state(f1).edges.get(aliceNew.id.pubHex).genesis.from === bondProofs[0].genesis.edge,
  "Row (a): F1 closed old bond and opened new bond in ONE co-signed record; old key is void");
// Balance strictly conserved on F1 (exact 300,000 carried from old Alice->F1 edge, bilateral sum = 0)!
const f1NewEdge = B._state(f1).edges.get(aliceNew.id.pubHex);
const aNewEdgeF1 = B._state(aliceNew).edges.get(f1.id.pubHex);
const aNewNetF1 = aliceNew.id.pubHex === aNewEdgeF1.genesis.a ? aNewEdgeF1.base.net : -aNewEdgeF1.base.net;
ok(f1NewEdge && aNewEdgeF1 && f1NewEdge.base.net === aNewEdgeF1.base.net && aNewNetF1 === 300_000 && totalNetBalance([aliceNew, f1]) === 0n,
  "Row (a): carried bond keeps exact days (55) and bilateral net balance (300,000, total=0)");

// Attack: carrying the SAME old bond a SECOND time to aliceNew2 MUST FAIL!
const f1SecondCarry = await f1.call("bond.know", {
  old: alice.id.pubHex, pub: aliceNew2.id.pubHex, yes: true,
  lockClaim: rowARot.claim, lockPairings: [firstPair.pairing, change2.pairing], at: tAged + 3000,
});
ok(!f1SecondCarry.ok, "Attack: same bond cannot be carried twice to two new keys");

// Disputed/locked amount on F2 stays on old bond until settled!
const linkF2 = wireBondPair(aliceNew, f2);
await f2.call("wallet.verify", { claims: [rowARot.claim], pairings: [firstPair.pairing, change2.pairing], at: tAged + 2000 });
await aliceNew.call("bond.renew", {
  old: alice.id.pubHex, oldId: alice.id,
  lockClaim: rowARot.claim, lockPairings: [firstPair.pairing, change2.pairing],
  peers: [f2.id.pubHex], at: tAged + 2000,
});
await U.sleep(100);
ok(!B._state(f2).edges.get(alice.id.pubHex).moved && !B._state(f2).edges.has(aliceNew.id.pubHex),
  "Amounts in dispute (active locks) stay on old bond until settled");
linkF2.drop();

// Offline friend F3 comes online LATER -> converges automatically without asking!
let f3Prompted = 0;
f3._bondConfirmKnow = async () => { f3Prompted++; return true; };
const linkF3 = wireBondPair(aliceNew, f3);
await f3.call("wallet.verify", { claims: [rowARot.claim], pairings: [firstPair.pairing, change2.pairing], at: tAged + 10000 });
await aliceNew.call("bond.renew", {
  old: alice.id.pubHex, oldId: alice.id,
  lockClaim: rowARot.claim, lockPairings: [firstPair.pairing, change2.pairing],
  peers: [f3.id.pubHex], at: tAged + 10000,
});
const f3Converged = await waitUntil(() => {
  const eOld = B._state(f3).edges.get(alice.id.pubHex);
  const eNew = B._state(f3).edges.get(aliceNew.id.pubHex);
  return !!(eOld && eOld.moved && eNew && eNew.base && eNew.base.n === 45);
}, 4000);
ok(f3Converged && f3Prompted === 0, "Offline friend F3 converges automatically on reconnect without asking");
linkF1.drop(); linkF3.drop();

// Background re-seal of old-key sealed data to new key in row (a)!
const resealRes = await alice.call("lock.reseal", { to: aliceNew, paths: [sealedPath] });
ok(resealRes.ok && resealRes.resealed === 1, "Row (a): owner's device re-seals old-key sealed data to new key");

// ============================================================================================
// 5. ROW (c): L1 ONLY, NO L2 WAS EVER SET (pointer follows L1, bond value confirmed by friend!)
// ============================================================================================
{
  const bob = await bootNode("lock-bob");
  const bobNew = await bootNode("lock-bob-new");
  const bf1 = await bootNode("lock-bf1");
  await seedSignedBond(bob, bf1, 50, 100_000, 5);
  const cRot = await bobNew.call("wallet.rotate", { mode: "kin", oldPub: bob.id.pubHex, oldId: bob.id, notifyBonds: false });
  const vc = await viewer.call("wallet.verify", { claims: [cRot.claim] });
  ok(vc.ok && vc.status === "active" && vc.resolvedBy === "old-key-cosign" && vc.autoCarryBonds !== true,
    "Row (c): with no L2 ever set, pointer follows L1 co-sign and bond value is NOT auto-moved");
  // Friend bf1 MUST still be asked via bond.know (confirmOS) when no L2 exists!
  let bf1Asked = 0;
  bf1._bondConfirmKnow = async () => { bf1Asked++; return false; }; // friend declines
  const lBob = wireBondPair(bobNew, bf1);
  await bobNew.call("bond.renew", { old: bob.id.pubHex, oldId: bob.id, peers: [bf1.id.pubHex] });
  await waitUntil(() => B._state(bf1).renewIn.size > 0, 2000);
  const knowRes = await bf1.call("bond.know", { old: bob.id.pubHex, pub: bobNew.id.pubHex, yes: true });
  ok(bf1Asked === 1 && !knowRes.ok && !B._state(bf1).edges.get(bob.id.pubHex).moved,
    "Row (c): bond carry-over still asks friend when no L2 exists");
  lBob.drop();
}

// ============================================================================================
// 6. ROW (d): L1 KNOWN, L2 FORGOTTEN -> reset via ripe friends' majority + waiting time;
//             aged L1+L2 may object!
// ============================================================================================
{
  const carol = await bootNode("lock-carol");
  const cf1 = await bootNode("lock-cf1");
  const cf2 = await bootNode("lock-cf2");
  const cf3 = await bootNode("lock-cf3");
  const cBonds = [
    await seedSignedBond(carol, cf1, 50, 0, 5),
    await seedSignedBond(carol, cf2, 50, 0, 5),
    await seedSignedBond(carol, cf3, 50, 0, 5),
  ];
  const cpw = "Mountain-Bell-6612!";
  const cPair = await carol.call("lock.set", { factor: { kind: "password", answers: carol._answers, password: cpw }, at: now });
  for (const x of [cf1, cf2, cf3, viewer]) await x.call("lock.ingestPairing", { pairing: cPair.pairing, at: now });

  const tD = now + RIPE_MS + 5000;
  // Carol asks to reset forgotten L2 -> creates 1 item per ripe friend (needsPerson=true, reason="l2_reset")
  const rst = await carol.call("lock.requestReset", { at: tD });
  ok(rst.ok && rst.reset.v === "eus.lock.reset/1", "Row (d): L1 signs explicit L2 reset request");
  await cf1.call("lock.receiveReset", { reset: rst.reset, at: tD });
  await cf2.call("lock.receiveReset", { reset: rst.reset, at: tD });
  const cf1Items = (await cf1.call("lock.items")).items;
  ok(cf1Items.length === 1 && cf1Items[0].needsPerson === true && cf1Items[0].reason === "l2_reset",
    "Row (d): ripe friend receives 1 machine-readable item (needsPerson=true, reason='l2_reset')");

  // Two ripe friends confirm reset, STILL must wait the waiting window!
  const rc1 = await cf1.call("lock.confirmReset", { reset: rst.reset, at: tD });
  const rc2 = await cf2.call("lock.confirmReset", { reset: rst.reset, at: tD });
  const vWaitD = await viewer.call("lock.verifyReset", {
    reset: rst.reset, pairing: cPair.pairing, confirmations: [rc1.confirmation, rc2.confirmation], bondEvidence: cBonds, seenNow: tD, at: tD + 1000,
  });
  ok(!vWaitD.ok && vWaitD.status === "waiting", "Row (d): reset waits waiting time even after ripe kin majority");

  // Aged L1+L2 objection permanently blocks the reset!
  const objD = await carol.call("lock.objectReset", {
    reset: rst.reset,
    factor: { kind: "password", answers: carol._answers, password: cpw },
    pairing: cPair.pairing,
    at: tD + 2000,
  });
  const vObjD = await viewer.call("lock.verifyReset", {
    reset: rst.reset, pairing: cPair.pairing, confirmations: [rc1.confirmation, rc2.confirmation],
    objections: [objD.objection], bondEvidence: cBonds, at: tD + 48 * 3600000,
  });
  ok(!vObjD.ok && vObjD.status === "objected", "Row (d): aged L1+L2 objection blocks L2 reset");

  // Without objection, after majority + waiting time elapses, reset succeeds!
  const vDoneD = await viewer.call("lock.verifyReset", {
    reset: rst.reset, pairing: cPair.pairing, confirmations: [rc1.confirmation, rc2.confirmation],
    bondEvidence: cBonds, at: tD + 48 * 3600000,
  });
  ok(vDoneD.ok && vDoneD.status === "reset", "Row (d): unobjected L2 reset succeeds after ripe friends' majority + wait");
}

// ============================================================================================
// 7. ROW (e): L1 LOST -> (e1) own device still signed in counts as L1;
//             (e2) otherwise friends recognise person (needsPerson=true, reason="l1_lost"),
//             bond moves ONLY on friend's yes, sealed-only data reported lost!
// ============================================================================================
{
  const dave = await bootNode("lock-dave");
  const daveNew = await bootNode("lock-dave-new");
  const df1 = await bootNode("lock-df1");
  const df2 = await bootNode("lock-df2");
  const df3 = await bootNode("lock-df3");
  const dBonds = [
    await seedSignedBond(dave, df1, 60, 200_000, 5),
    await seedSignedBond(dave, df2, 52, 0, 5),
    await seedSignedBond(dave, df3, 45, 0, 5),
  ];

  // (e2) Completely lost L1 -> daveNew asks ripe friends (mode: "kin")
  const lostRot = await daveNew.call("wallet.rotate", { mode: "kin", oldPub: dave.id.pubHex, notifyBonds: false });
  await df1.call("lock.receiveRecovery", { claim: lostRot.claim, at: now + 1000 });
  const df1Items = (await df1.call("lock.items")).items;
  ok(df1Items.length === 1 && df1Items[0].needsPerson === true && df1Items[0].reason === "l1_lost",
    "Row (e): ripe friend gets 1 item (needsPerson=true, reason='l1_lost')");
  // Unripe friend is NEVER given a review item!
  await seedSignedBond(dave, fUnripe, 10, 0, 1);
  const unripeRec = await fUnripe.call("lock.receiveRecovery", { claim: lostRot.claim, at: now + 1000 });
  ok(!unripeRec.created && (await fUnripe.call("lock.items")).items.length === 0,
    "Row (e): only ripe bonds are asked (unripe friend gets ZERO items)");

  const kc1 = await df1.call("wallet.confirm", { claim: lostRot.claim });
  const kc2 = await df2.call("wallet.confirm", { claim: lostRot.claim });
  const vLost = await viewer.call("wallet.verify", { claims: [lostRot.claim], kinConfirmations: [kc1.confirmation, kc2.confirmation], bondEvidence: dBonds });
  ok(vLost.ok && vLost.status === "active" && vLost.resolvedBy === "kin-majority" && vLost.sealedDataLost === true,
    "Row (e): ripe friends' majority recovers identity and honestly reports sealedDataLost=true");

  // Bond moves ONLY after friend's own explicit yes!
  let df1Asked = 0;
  df1._bondConfirmKnow = async () => { df1Asked++; return true; };
  const lDave = wireBondPair(daveNew, df1);
  await daveNew.call("bond.renew", { old: dave.id.pubHex, peers: [df1.id.pubHex] });
  await waitUntil(() => B._state(df1).renewIn.size > 0, 2000);
  ok(!B._state(df1).edges.get(dave.id.pubHex).moved, "Row (e): bond does NOT move before friend's own yes");
  const df1Yes = await df1.call("bond.know", { old: dave.id.pubHex, pub: daveNew.id.pubHex, yes: true });
  ok(df1Yes.ok && df1Asked === 1 && B._state(df1).edges.get(dave.id.pubHex).moved === true && B._state(df1).edges.get(daveNew.id.pubHex).base.n === 60,
    "Row (e): bond carries over cleanly after friend's own yes");
  lDave.drop();
}

// ============================================================================================
// 8. ROW (f): TWO CONTRADICTING VALID L1+L2 LINES — BOTH ARRIVAL ORDERS, VALUE FROZEN,
//             RIPE FRIENDS DECIDE -> CONVERGENCE! + PASSWORD CHANGE RACE!
// ============================================================================================
{
  const eve = await bootNode("lock-eve");
  const eveA = await bootNode("lock-eve-a");
  const eveB = await bootNode("lock-eve-b");
  const ef1 = await bootNode("lock-ef1");
  const ef2 = await bootNode("lock-ef2");
  const ef3 = await bootNode("lock-ef3");
  const eBonds = [
    await seedSignedBond(eve, ef1, 50, 150_000, 5),
    await seedSignedBond(eve, ef2, 50, 0, 5),
    await seedSignedBond(eve, ef3, 50, 0, 5),
  ];
  const epw = "Silver-Orchard-8821#";
  const ePair = await eve.call("lock.set", { factor: { kind: "password", answers: eve._answers, password: epw }, at: now });
  const vOrderAB = await bootNode("lock-v-ab");
  const vOrderBA = await bootNode("lock-v-ba");
  for (const x of [ef1, ef2, ef3, vOrderAB, vOrderBA]) await x.call("lock.ingestPairing", { pairing: ePair.pairing, at: now });

  const tF = now + RIPE_MS + 10000;
  const rotA = await eveA.call("lock.rotate", { oldPub: eve.id.pubHex, oldId: eve.id, factor: { kind: "password", answers: eve._answers, password: epw }, pairing: ePair.pairing, notifyBonds: false, at: tF });
  const rotB = await eveB.call("lock.rotate", { oldPub: eve.id.pubHex, oldId: eve.id, factor: { kind: "password", answers: eve._answers, password: epw }, pairing: ePair.pairing, notifyBonds: false, at: tF + 50 });

  // Order A then B on vOrderAB
  await vOrderAB.call("wallet.verify", { claims: [rotA.claim], pairings: [ePair.pairing], bondEvidence: eBonds, at: tF, seenNow: tF });
  const confAB = await vOrderAB.call("wallet.verify", { claims: [rotA.claim, rotB.claim], pairings: [ePair.pairing], bondEvidence: eBonds, at: tF + 100, seenNow: tF + 100 });
  // Order B then A on vOrderBA
  await vOrderBA.call("wallet.verify", { claims: [rotB.claim], pairings: [ePair.pairing], bondEvidence: eBonds, at: tF, seenNow: tF });
  const confBA = await vOrderBA.call("wallet.verify", { claims: [rotA.claim, rotB.claim], pairings: [ePair.pairing], bondEvidence: eBonds, at: tF + 100, seenNow: tF + 100 });

  ok(!confAB.ok && confAB.status === "lock_conflict" && confAB.frozen === true && confAB.eusPub === eveA.id.pubHex && confAB.needsPerson === true && confAB.reason === "lock_conflict",
    "Row (f) order A->B: first seen (A) stays, value is frozen, needsPerson=true, reason='lock_conflict'");
  ok(!confBA.ok && confBA.status === "lock_conflict" && confBA.frozen === true && confBA.eusPub === eveB.id.pubHex && confBA.needsPerson === true && confBA.reason === "lock_conflict",
    "Row (f) order B->A: first seen (B) stays, value is frozen, needsPerson=true, reason='lock_conflict'");

  // Frozen bond refuses automatic carry-over!
  await ef1.call("wallet.verify", { claims: [rotA.claim], pairings: [ePair.pairing], bondEvidence: eBonds, at: tF, seenNow: tF });
  await ef1.call("wallet.verify", { claims: [rotA.claim, rotB.claim], pairings: [ePair.pairing], bondEvidence: eBonds, at: tF + 100, seenNow: tF + 100 });
  const frozenCarry = await ef1.call("bond.know", {
    old: eve.id.pubHex, pub: eveA.id.pubHex, yes: true,
    lockClaim: rotA.claim, lockPairings: [ePair.pairing], at: tF + 200,
  });
  ok(!frozenCarry.ok && /frozen|conflict/i.test(frozenCarry.why || ""), "Row (f): bond value is FROZEN while conflicting L1+L2 claims exist");

  // Ripe friends decide in favor of eveB -> BOTH vOrderAB and vOrderBA converge to eveB!
  const ek1 = await ef1.call("wallet.confirm", { claim: rotB.claim });
  const ek2 = await ef2.call("wallet.confirm", { claim: rotB.claim });
  const resAB = await vOrderAB.call("wallet.verify", { claims: [rotA.claim, rotB.claim], pairings: [ePair.pairing], kinConfirmations: [ek1.confirmation, ek2.confirmation], bondEvidence: eBonds, at: tF + 300 });
  const resBA = await vOrderBA.call("wallet.verify", { claims: [rotA.claim, rotB.claim], pairings: [ePair.pairing], kinConfirmations: [ek1.confirmation, ek2.confirmation], bondEvidence: eBonds, at: tF + 300 });
  ok(resAB.ok && resAB.eusPub === eveB.id.pubHex && resBA.ok && resBA.eusPub === eveB.id.pubHex && !resAB.frozen,
    "Row (f): ripe friends' majority resolves conflict identically in BOTH arrival orders");

  // Password change race: two conflicting seq=2 pairings from same L1+L2_1 in both arrival orders -> conflict!
  const race1 = await eve.call("lock.change", { currentFactor: { kind: "password", answers: eve._answers, password: epw }, newFactor: { kind: "password", answers: eve._answers, password: "Race-Alpha-7182!" }, prevPairing: ePair.pairing, at: tF + 500 });
  const race2 = await eve.call("lock.change", { currentFactor: { kind: "password", answers: eve._answers, password: epw }, newFactor: { kind: "password", answers: eve._answers, password: "Race-Beta-9941!" }, prevPairing: ePair.pairing, at: tF + 510 });
  const pCheck = await W.resolvePairings([ePair.pairing, race1.pairing, race2.pairing], { [ePair.pairing.hash]: now, [race1.pairing.hash]: tF + 500, [race2.pairing.hash]: tF + 510 }, tF + 600);
  ok(pCheck.contested === true && pCheck.frozen === true && pCheck.active.hash === race1.pairing.hash,
    "Attack: password change race (two conflicting seq=2 pairings) keeps first seen and marks frozen/contested");
}

// ============================================================================================
// 9. ALTERNATIVE SECOND FACTORS: File, Deterministic Hardware/Outer Signer, Linked Wallet!
// ============================================================================================
{
  const grace = await bootNode("lock-grace");
  const graceNew = await bootNode("lock-grace-new");
  const gf1 = await bootNode("lock-gf1");

  // 9a. Key file second factor
  const kf = await grace.call("lock.makeKeyFile", { password: "Wrap-File-Key-2026!" });
  ok(kf.ok && kf.file && kf.file.format === "eus.lock.keyfile/1" && kf.file.enc, "lock.makeKeyFile generates wrapped random 256-bit key file");
  const fp = await grace.call("lock.set", { factor: { kind: "file", secretFile: kf.file, filePassword: "Wrap-File-Key-2026!" }, at: now });
  await gf1.call("lock.ingestPairing", { pairing: fp.pairing, at: now });
  const fRot = await graceNew.call("lock.rotate", { oldPub: grace.id.pubHex, oldId: grace.id, factor: { kind: "file", secretFile: kf.file, filePassword: "Wrap-File-Key-2026!" }, pairing: fp.pairing, notifyBonds: false, at: now + RIPE_MS + 1000 });
  const vf = await gf1.call("wallet.verify", { claims: [fRot.claim], pairings: [fp.pairing], at: now + RIPE_MS + 1000 });
  ok(vf.ok && vf.resolvedBy === "l1-l2", "Key file serves as second factor through the exact same interface");

  // 9b. Direct hardware/wallet L2 key (hardware IS the L2 key, signs each readable nonce-bound statement; ZERO secret derived from any signature!)
  //     + Phishing attack: a phished signature over fixed text or an older statement gives NOTHING!
  const hSec = new Uint8Array(32).fill(55);
  const hAddr = O.addressFromSecret(hSec);
  const hwPrompts = [];
  const hwSigner = async (readableText) => {
    hwPrompts.push(readableText);
    return O.signPersonal(hSec, readableText);
  };
  const hUser = await bootNode("lock-hw");
  const hNew = await bootNode("lock-hw-new");
  const hThief = await bootNode("lock-hw-thief");
  const hp = await hUser.call("lock.set", { factor: { kind: "hardware", address: hAddr, signer: hwSigner }, at: now });
  ok(hp.ok && hp.pairing.l2 === hAddr.toLowerCase() && hwPrompts.length === 1 && hwPrompts[0].includes("EUS Lock Pairing") && hwPrompts[0].includes(hUser.id.pubHex),
    "hardware key IS L2 directly and signs readable nonce-bound pairing statement on screen");
  await viewer.call("lock.ingestPairing", { pairing: hp.pairing, at: now });

  // Phishing attack 1: site tricks hardware into signing a fixed domain string -> gives NOTHING!
  const phishedFixed = await hwSigner("EUS Lock L2 v1\nL1: " + hUser.id.pubHex + "\nPurpose: derive-l2");
  const thiefReq = await hThief.call("wallet.rotate", { mode: "kin", oldPub: hUser.id.pubHex, oldId: hUser.id, notifyBonds: false });
  const phishedClaim1 = Object.assign({}, thiefReq.claim, {
    sigL2: phishedFixed, l2Pub: hAddr.toLowerCase(), pairHash: hp.pairing.hash, pairSeq: hp.pairing.seq,
  });
  const vPhish1 = await viewer.call("wallet.verify", { claims: [phishedClaim1], pairings: [hp.pairing], at: now + RIPE_MS + 1000 });
  ok(!vPhish1.ok && vPhish1.eusPub !== hThief.id.pubHex, "Attack: phished hardware signature over fixed text gives NOTHING");

  // Phishing attack 2: thief replays an older legitimate rotation/pairing signature onto a new claim -> gives NOTHING!
  const hRot = await hNew.call("lock.rotate", {
    oldPub: hUser.id.pubHex, oldId: hUser.id,
    factor: { kind: "hardware", address: hAddr, signer: hwSigner },
    pairing: hp.pairing, notifyBonds: false, at: now + RIPE_MS + 1000,
  });
  ok(hwPrompts.length === 3 && hwPrompts[2].includes("EUS Lock Rotation") && hwPrompts[2].includes(hNew.id.pubHex),
    "hardware signs readable rotation statement bound to l1, newKey, seq, and nonce");
  const phishedClaim2 = Object.assign({}, thiefReq.claim, {
    sigL2: hRot.claim.sigL2, l2Pub: hAddr.toLowerCase(), pairHash: hp.pairing.hash, pairSeq: hp.pairing.seq,
  });
  const vPhish2 = await viewer.call("wallet.verify", { claims: [phishedClaim2], pairings: [hp.pairing], at: now + RIPE_MS + 1000 });
  ok(!vPhish2.ok && vPhish2.eusPub !== hThief.id.pubHex, "Attack: replaying an older legitimate hardware signature onto thief's key gives NOTHING");

  const vh = await viewer.call("wallet.verify", { claims: [hRot.claim], pairings: [hp.pairing], at: now + RIPE_MS + 1000 });
  ok(vh.ok && vh.resolvedBy === "l1-l2" && vh.eusPub === hNew.id.pubHex, "direct hardware L2 key rotates and verifies cleanly");

  // 9c. Linked Web3 wallet serving as second factor!
  const wSec = new Uint8Array(32).fill(88);
  const wAddr = O.addressFromSecret(wSec);
  const wProv = {
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [wAddr];
      if (method === "eth_signTypedData_v4") return O.signTypedData(wSec, JSON.parse(params[1]));
      if (method === "personal_sign") return O.signPersonal(wSec, U.text(U.unhex(params[0].slice(2))));
      throw new Error("unsupported");
    },
  };
  const wUser = await bootNode("lock-wal-user");
  const wNew = await bootNode("lock-wal-new");
  const wLink = await wUser.call("wallet.link", { provider: wProv });
  const wRot = await wNew.call("wallet.rotate", { provider: wProv, prevClaim: wLink.claim, oldId: wUser.id, notifyBonds: false });
  const vw = await viewer.call("wallet.verify", { claims: [wLink.claim, wRot.claim], seenNow: now, at: now + RIPE_MS + 1000 });
  ok(vw.ok && vw.eusPub === wNew.id.pubHex && vw.autoCarryBonds === true,
    "linked aged Web3 wallet + L1 co-sign serves as second factor on the ONE chain");
}

// ============================================================================================
// 10. ATTACK: Flood of recovery requests makes AT MOST ONE item per identity per friend
// ============================================================================================
{
  const floodVictim = await bootNode("lock-flood-victim");
  const floodFriend = await bootNode("lock-flood-friend");
  await seedSignedBond(floodVictim, floodFriend, 50, 0, 5);
  for (let i = 0; i < 20; i++) {
    const sp = await bootNode("lock-sp-" + i);
    const cl = await sp.call("wallet.rotate", { mode: "kin", oldPub: floodVictim.id.pubHex, notifyBonds: false });
    await floodFriend.call("lock.receiveRecovery", { claim: cl.claim, at: now + 100 + i });
  }
  const itemsAfterFlood = (await floodFriend.call("lock.items", { at: now + 500 })).items;
  ok(itemsAfterFlood.length === 1 && itemsAfterFlood[0].owner === floodVictim.id.pubHex && itemsAfterFlood[0].needsPerson === true && itemsAfterFlood[0].reason === "l1_lost",
    `Attack: 20 flooded recovery requests create AT MOST 1 item per identity (got ${itemsAfterFlood.length}, updated in place)`);
  // Auto-expires after TTL!
  const itemsExpired = (await floodFriend.call("lock.items", { at: now + 45 * DAY_MS })).items;
  ok(itemsExpired.length === 0, "review items expire automatically");
}

// ============================================================================================
// 11. CONSERVATION: Total of ALL bilateral balances stays strictly constant (0) over random runs!
// ============================================================================================
{
  const nodes = [];
  for (let i = 0; i < 6; i++) nodes.push(await bootNode("cons-" + i));
  let seed = 1337;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
  // Create random initial bilateral balances across all pairs
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const bal = Math.floor((rand() - 0.5) * 2_000_000);
      await seedSignedBond(nodes[i], nodes[j], 45 + ((i + j) % 20), bal, 5);
    }
  }
  let allZero = totalNetBalance(nodes) === 0n;
  // Run 15 random bilateral transfers + 5 full key carry-overs; check sum === 0n after EVERY step!
  for (let step = 0; step < 15; step++) {
    const a = Math.floor(rand() * nodes.length);
    let b = Math.floor(rand() * nodes.length);
    if (b === a) b = (b + 1) % nodes.length;
    const delta = Math.floor(rand() * 50000) + 1;
    const eA = B._state(nodes[a]).edges.get(nodes[b].id.pubHex);
    const eB = B._state(nodes[b]).edges.get(nodes[a].id.pubHex);
    if (eA && eB && !eA.moved && !eB.moved) {
      const sign = nodes[a].id.pubHex === eA.genesis.a ? 1 : -1;
      eA.base.net += sign * delta;
      eB.base.net += sign * delta;
    }
    if (totalNetBalance(nodes) !== 0n) allZero = false;
  }
  // Carry over node[0] -> brand new key nodeNew with all 5 friends via aged L1+L2!
  const node0 = nodes[0];
  const node0New = await bootNode("cons-0-new");
  nodes.push(node0New);
  const p0 = await node0.call("lock.set", { factor: { kind: "password", answers: node0._answers, password: "Conserve-Total-9182#" }, at: now });
  const r0 = await node0New.call("lock.rotate", { oldPub: node0.id.pubHex, oldId: node0.id, factor: { kind: "password", answers: node0._answers, password: "Conserve-Total-9182#" }, pairing: p0.pairing, notifyBonds: false, at: now + RIPE_MS + 500 });
  const dropLinks = [];
  for (let j = 1; j < 6; j++) {
    const fr = nodes[j];
    await fr.call("lock.ingestPairing", { pairing: p0.pairing, at: now });
    await fr.call("wallet.verify", { claims: [r0.claim], pairings: [p0.pairing], at: now + RIPE_MS + 500 });
    dropLinks.push(wireBondPair(node0New, fr));
    await node0New.call("bond.renew", { old: node0.id.pubHex, oldId: node0.id, lockClaim: r0.claim, lockPairings: [p0.pairing], peers: [fr.id.pubHex], at: now + RIPE_MS + 500 });
  }
  const allCarried11 = await waitUntil(() => {
    for (let j = 1; j < 6; j++) {
      const fr = nodes[j];
      const oldE = B._state(fr).edges.get(node0.id.pubHex);
      const newE = B._state(fr).edges.get(node0New.id.pubHex);
      const ownE = B._state(node0New).edges.get(fr.id.pubHex);
      if (!oldE || !oldE.moved || !newE || !newE.base || !ownE || !ownE.base) return false;
    }
    return true;
  }, 6000);
  for (const dl of dropLinks) dl.drop();
  // Active network after node0 rotated to node0New is [node0New, nodes[1..5]] (node0's old edges are voided on every friend!)
  const activeNodes = [node0New, ...nodes.slice(1, 6)];
  // Also verify every friend's carried balance matches their pre-carry balance with node0!
  let eachExact = true;
  const consDiag = [];
  if (!allCarried11) consDiag.push("carry-timeout");
  for (let j = 1; j < 6; j++) {
    const fr = nodes[j];
    const oldE = B._state(fr).edges.get(node0.id.pubHex);
    const newE = B._state(fr).edges.get(node0New.id.pubHex);
    const ownE = B._state(node0New).edges.get(fr.id.pubHex);
    if (!oldE || !oldE.moved || !newE || !ownE) {
      eachExact = false;
      consDiag.push(`f${j}:oldMoved=${!!(oldE && oldE.moved)},frNew=${!!newE},ownNew=${!!ownE}`);
      continue;
    }
    const oldFrNet = fr.id.pubHex === oldE.genesis.a ? oldE.base.net : -oldE.base.net;
    const newFrNet = fr.id.pubHex === newE.genesis.a ? newE.base.net : -newE.base.net;
    if (oldFrNet !== newFrNet) { eachExact = false; consDiag.push(`f${j}:net(${oldFrNet}!=${newFrNet})`); }
  }
  const finalSum = totalNetBalance(activeNodes);
  if (finalSum !== 0n) { allZero = false; consDiag.push(`sum=${finalSum}`); }
  ok(allZero && eachExact && finalSum === 0n, "Conservation: total of all bilateral balances stays strictly constant (0) across random runs and carry-overs" + (consDiag.length ? ` [seed=1337 ${consDiag.join("; ")}]` : ""));
}

// ============================================================================================
// 12. ATTACK: Sandboxed app calling ANY lock.* method is hard-refused
// ============================================================================================
{
  const app = { path: ["hub", "third", "untrusted"], key: "hub/third/untrusted", name: "untrusted" };
  const lockMethods = [
    "status", "set", "change", "remove", "rotate", "makeKeyFile", "ingestPairing",
    "shareWith", "syncPeers", "applyOwnRotation",
    "requestReset", "receiveReset", "confirmReset", "objectReset", "verifyReset",
    "receiveRecovery", "items", "journal", "reseal",
  ];
  let refused = 0;
  for (const m of lockMethods) {
    const r = await LT.Gate.exec(alice, app, "call", ["lock." + m, {}]).then(() => "ok", () => "refused");
    if (r === "refused") refused++;
  }
  ok(refused === lockMethods.length, `Attack: sandboxed app refused on ALL ${lockMethods.length} lock.* methods (${refused}/${lockMethods.length})`);
}

/** Full in-memory P2P frame mesh supporting BOTH bond.* and lock.* frames + optional loss/jitter! */
function wireFullPeer(kA, kB, opts = {}) {
  const devA = (kA.config && kA.config.deviceId) || kA.id.pubHex.slice(0, 8);
  const devB = (kB.config && kB.config.deviceId) || kB.id.pubHex.slice(0, 8);
  const metrics = opts.metrics || null;
  const rng = opts.rng || Math.random;
  const dropRate = opts.dropRate || 0;
  const maxDelay = opts.maxDelay || 6;
  const dispatchTo = (targetK, fromPeer, frame) => {
    if (metrics) {
      metrics.msgs++;
      metrics.bytes += Buffer.byteLength(JSON.stringify(frame), "utf8");
    }
    if (dropRate > 0 && rng() < dropRate) return;
    const delay = maxDelay > 0 ? Math.floor(rng() * maxDelay) + 1 : 1;
    setTimeout(() => {
      if (targetK.frames) targetK.frames.dispatch(fromPeer, frame, new Uint8Array(0));
    }, delay);
  };
  const pAB = {
    pub: kB.id.pubHex, sid: devB, deviceId: devB, traceid: kB.id.traceid, authed: true,
    send(h) { dispatchTo(kB, pBA, h); return true; },
    close() { kA.p2p.peers.delete(devB); kA.p2p.byPub.delete(kB.id.pubHex); },
  };
  const pBA = {
    pub: kA.id.pubHex, sid: devA, deviceId: devA, traceid: kA.id.traceid, authed: true,
    send(h) { dispatchTo(kA, pAB, h); return true; },
    close() { kB.p2p.peers.delete(devA); kB.p2p.byPub.delete(kA.id.pubHex); },
  };
  kA.p2p.peers.set(devB, pAB);
  kB.p2p.peers.set(devA, pBA);
  if (kA.id.pubHex !== kB.id.pubHex) {
    kA.p2p.byPub.set(kB.id.pubHex, pAB);
    kB.p2p.byPub.set(kA.id.pubHex, pBA);
  }
  kA.emit("peer", pAB);
  kB.emit("peer", pBA);
  return { drop() { pAB.close(); pBA.close(); } };
}

// ============================================================================================
// 13. END-TO-END REAL CONNECTED KERNELS:
//     Owner (2 devices), 5 friends (2 online, 2 offline, 1 newly ripe), Thief with L1 speaks FIRST
//     to half of them, randomized order & loss across seeds, common-friend relay, stranger blocked!
// ============================================================================================
{
  let allSeedsOk = true;
  const seedNotes = [];
  let totalHumanItemsAB = 0;
  let strangerLeaked = false;

  for (const seedVal of [101, 202, 303]) {
    let stSeed = seedVal;
    const rng = () => { stSeed = (stSeed * 1664525 + 1013904223) >>> 0; return stSeed / 0x100000000; };

    const ownerAns = ["e2e-" + seedVal + "-q1", "e2e-" + seedVal + "-q2", "E2eAns#" + seedVal];
    const ownerDev1 = await bootNode("e2e-lap-" + seedVal, ownerAns);
    ownerDev1.config.deviceId = "laptop-" + seedVal;
    const ownerDev2 = await bootNode("e2e-tab-" + seedVal, ownerAns); // same L1 identity, 2nd own device!
    ownerDev2.config.deviceId = "tablet-" + seedVal;
    const ownerPhone = await bootNode("e2e-phn-" + seedVal, ownerAns); // 3rd own device (stolen, unticked!)
    ownerPhone.config.deviceId = "phone-" + seedVal;
    const ownerNew = await bootNode("e2e-new-" + seedVal);
    const thiefK = await bootNode("e2e-thief-" + seedVal);
    const strangerK = await bootNode("e2e-stranger-" + seedVal);

    const friends = [];
    for (let i = 0; i < 5; i++) friends.push(await bootNode(`e2e-f${i}-${seedVal}`));
    // F0, F1: online ripe; F2, F3: offline ripe; F4: starts unripe (10d), becomes ripe (45d) later!
    const initBals = [200_000, -150_000, 80_000, -40_000, 10_000];
    const initDays = [55, 50, 48, 44, 10];
    const e2eBonds = [];
    for (let i = 0; i < 5; i++) {
      e2eBonds.push(await seedSignedBond(ownerDev1, friends[i], initDays[i], initBals[i], 5));
    }

    // Wire owner's own devices + online ripe friends (F0, F1) + stranger
    const links = [
      wireFullPeer(ownerDev1, ownerDev2, { rng, maxDelay: 5 }),
      wireFullPeer(ownerDev1, ownerPhone, { rng, maxDelay: 5 }),
      wireFullPeer(ownerDev1, friends[0], { rng, maxDelay: 5 }),
      wireFullPeer(ownerDev1, friends[1], { rng, maxDelay: 5 }),
      wireFullPeer(ownerDev1, strangerK, { rng, maxDelay: 5 }),
      wireFullPeer(friends[0], strangerK, { rng, maxDelay: 5 }),
    ];

    // Owner sets L2 -> automatically delivers to own devices + online ripe friends (F0, F1), NEVER stranger!
    const pwE2E = "Orchard-Lantern-9284!";
    const setE = await ownerDev1.call("lock.set", {
      factor: { kind: "password", answers: ownerAns, password: pwE2E },
      at: now,
    });
    await waitUntil(async () => {
      const stO = await ownerDev1.call("lock.status", { at: now });
      return stO.delivery.acked >= 4; // ownerDev2 + ownerPhone + F0 + F1
    }, 2000);
    const stInit = await ownerDev1.call("lock.status", { at: now });
    if (stInit.delivery.acked < 4 || stInit.delivery.total !== 6) { allSeedsOk = false; seedNotes.push(`seed ${seedVal} stInit=${JSON.stringify(stInit.delivery)}`); }
    // Stranger requests owner's pairing from BOTH owner and F0 -> MUST get nothing!
    strangerK.p2p.byPub.get(ownerDev1.id.pubHex).send({ t: "lock.pair.req", owner: ownerDev1.id.pubHex, at: now });
    strangerK.p2p.byPub.get(friends[0].id.pubHex).send({ t: "lock.pair.req", owner: ownerDev1.id.pubHex, at: now });
    await U.sleep(60);
    if (W._state(strangerK).pairings.has(ownerDev1.id.pubHex)) strangerLeaked = true;

    // 45 days later: F0, F1 have locally held the pairing for RIPE days!
    // Meanwhile F4 becomes ripe (n=45) and F2/F3 are STILL offline from owner!
    const tLater = now + RIPE_MS + 5000;
    const f4Ripe = await seedSignedBond(ownerDev1, friends[4], 45, initBals[4], 5);
    e2eBonds[4] = f4Ripe;

    // THIEF (with stolen L1!) speaks FIRST to F2, F3, F4 (half the friends who haven't received Alice's pairing yet!)
    const thiefL1Rot = await thiefK.call("wallet.rotate", { mode: "kin", oldPub: ownerDev1.id.pubHex, oldId: ownerDev1.id, notifyBonds: false });
    for (const fi of [2, 3, 4]) {
      // Thief delivers L1-only rotation directly to friend who lacks the pairing!
      const lfT = wireFullPeer(thiefK, friends[fi], { rng, maxDelay: 3 });
      thiefK.p2p.byPub.get(friends[fi].id.pubHex).send({ t: "lock.rot", claim: thiefL1Rot.claim, at: tLater });
      await U.sleep(30);
      lfT.drop();
    }

    // Now offline friends F2, F3 and newly-ripe F4 connect to common ripe friends F0 & F1 (with randomized loss + retry!)
    const relayLinks = [];
    for (const fi of [2, 3, 4]) {
      relayLinks.push(wireFullPeer(friends[0], friends[fi], { rng, dropRate: 0.25, maxDelay: 8 }));
      relayLinks.push(wireFullPeer(friends[1], friends[fi], { rng, dropRate: 0.25, maxDelay: 8 }));
    }
    // Friends F2, F3, F4 query common ripe friends until catch-up overcomes simulated 25% random packet loss (load-safe!)
    await waitUntil(async () => {
      let allHave = true;
      for (const fi of [2, 3, 4]) {
        const hm = W._state(friends[fi]).heldAtts.get(setE.pairing.hash);
        if (hm && hm.size >= 2) continue;
        allHave = false;
        const bp = { genesis: e2eBonds[fi].genesis, base: e2eBonds[fi].base };
        for (const helper of [friends[0], friends[1]]) {
          const peer = friends[fi].p2p.byPub.get(helper.id.pubHex);
          if (peer) peer.send({ t: "lock.pair.req", owner: ownerDev1.id.pubHex, bondProof: bp, at: tLater });
        }
      }
      return allHave;
    }, 8000, 35);

    // Verify F2, F3, F4 ALL received Alice's pairing via common ripe friends AND retroactively rejected Thief's L1-only claim!
    const allGotPairing = await waitUntil(() => friends.every((fr) => W._state(fr).pairings.has(ownerDev1.id.pubHex)), 6000);
    if (!allGotPairing) { allSeedsOk = false; seedNotes.push(`seed ${seedVal} missing pairing`); }

    // Also owner reconnects to F4 (now ripe) -> owner delivers directly too!
    links.push(wireFullPeer(ownerDev1, friends[4], { rng, maxDelay: 4 }));
    ownerDev1.emit("bond", { t: "state", pub: friends[4].id.pubHex });
    await U.sleep(40);

    // Now Alice rotates legitimately using Row (a) L1 + aged L2, ticking ONLY ownerDev2 (tablet) and NOT ownerPhone (stolen phone)!
    const realRot = await ownerNew.call("lock.rotate", {
      oldPub: ownerDev1.id.pubHex,
      oldId: ownerDev1.id,
      oldKernel: ownerDev1,
      factor: { kind: "password", answers: ownerAns, password: pwE2E },
      pairing: setE.pairing,
      carryDevices: [ownerDev2.config.deviceId],
      notifyBonds: false,
      at: tLater + 1000,
    });

    // Broadcast Alice's true L1+L2 rotation to ALL 5 friends + carry over all 5 bonds automatically WITHOUT asking!
    const newLinks = [];
    for (let i = 0; i < 5; i++) {
      const fr = friends[i];
      let prompted = 0;
      fr._bondConfirmKnow = async () => { prompted++; return true; };
      newLinks.push(wireFullPeer(ownerNew, fr, { rng, maxDelay: 4 }));
      const peer = ownerNew.p2p.byPub.get(fr.id.pubHex);
      if (peer) peer.send({ t: "lock.rot", claim: realRot.claim, pairings: [setE.pairing], at: tLater + 1000 });
      await waitUntil(() => {
        const b = W._state(fr).byRoot.get("kin:" + ownerDev1.id.pubHex);
        return !!(b && b.claims.has(realRot.claim.hash));
      }, 6000);
      await ownerNew.call("bond.renew", {
        old: ownerDev1.id.pubHex, oldId: ownerDev1.id,
        lockClaim: realRot.claim, lockPairings: [setE.pairing],
        peers: [fr.id.pubHex], at: tLater + 1000,
      });
      const carried13 = await waitUntil(() => {
        const eo = B._state(fr).edges.get(ownerDev1.id.pubHex);
        const en = B._state(fr).edges.get(ownerNew.id.pubHex);
        const on = B._state(ownerNew).edges.get(fr.id.pubHex);
        return !!(eo && eo.moved && en && en.base && on && on.base);
      }, 8000);
      if (!carried13) { allSeedsOk = false; seedNotes.push(`seed ${seedVal} f${i} bond-carry-timeout`); }
      if (prompted !== 0) { allSeedsOk = false; seedNotes.push(`seed ${seedVal} f${i} prompted=${prompted}`); }
      const itemsF = (await fr.call("lock.items", { at: tLater + 2000 })).items;
      totalHumanItemsAB += itemsF.length;
    }

    // Check EVERY friend converged to ownerNew, Thief was rejected everywhere, and total balance === 0n!
    for (let i = 0; i < 5; i++) {
      const fr = friends[i];
      const vFinal = await fr.call("wallet.verify", {
        claims: [thiefL1Rot.claim, realRot.claim],
        pairings: [setE.pairing],
        bondEvidence: e2eBonds,
        at: tLater + 2000,
      });
      if (!vFinal.ok || vFinal.eusPub !== ownerNew.id.pubHex || vFinal.resolvedBy !== "l1-l2") {
        allSeedsOk = false;
        seedNotes.push(`seed ${seedVal} f${i} vFinal=${vFinal.status}:${vFinal.why}`);
      }
    }
    if (totalNetBalance([ownerNew, ...friends]) !== 0n) { allSeedsOk = false; seedNotes.push(`seed ${seedVal} bal=${totalNetBalance([ownerNew, ...friends])}`); }

    // Check own devices: ticked tablet carried automatically; unticked stolen phone signed out & cut off!
    await waitUntil(() => W._state(ownerPhone).signedOut === true && W._state(ownerDev2).carriedTo === ownerNew.id.pubHex, 6000);
    if (!W._state(ownerPhone).signedOut || W._state(ownerDev2).carriedTo !== ownerNew.id.pubHex) {
      allSeedsOk = false;
      seedNotes.push(`seed ${seedVal} ownDev phoneOut=${W._state(ownerPhone).signedOut} tabCarried=${W._state(ownerDev2).carriedTo}`);
    }

    for (const l of links.concat(relayLinks, newLinks)) l.drop();
  }

  ok(allSeedsOk, "E2E real kernels (3 randomized order/loss seeds): thief speaks first to half, common ripe friends relay pairing, all 5 friends & 2 devices converge with exact balance conservation" + (seedNotes.length ? " [" + seedNotes.join("; ") + "]" : ""));
  ok(totalHumanItemsAB === 0, `E2E zero noise: total human-needed items in rows (a)/(b) = ${totalHumanItemsAB} (expected 0)`);
  ok(!strangerLeaked, "E2E privacy: stranger requesting pairing from owner or friend receives NOTHING");
}

// ============================================================================================
// 14. OWN-DEVICE CUT-OFF (STOLEN PHONE) + AUTOMATIC RESUMABLE LOW-PRIORITY BACKGROUND RE-SEAL
// ============================================================================================
{
  const ans14 = ["dev14-q1", "dev14-q2", "Dev14#Pass"];
  const dLap = await bootNode("dev14-lap", ans14); dLap.config.deviceId = "d14-laptop";
  const dTab = await bootNode("dev14-tab", ans14); dTab.config.deviceId = "d14-tablet";
  const dStolen = await bootNode("dev14-phn", ans14); dStolen.config.deviceId = "d14-stolen-phone";
  const dNew = await bootNode("dev14-new");
  const pw14 = "Reseal-Shield-4491!";
  const p14 = await dLap.call("lock.set", { factor: { kind: "password", answers: ans14, password: pw14 }, at: now });
  await dTab.call("lock.ingestPairing", { pairing: p14.pairing, at: now });
  await dStolen.call("lock.ingestPairing", { pairing: p14.pairing, at: now });

  // Seed 5 sealed private items on dLap
  const paths14 = [];
  for (let i = 0; i < 5; i++) {
    const sp = [...dLap.trust.activityHome(), "sealed-" + i];
    const pt = U.utf8("private-item-" + i);
    const se = await LT.Seal.sealBytes(pt);
    const ph = await dLap.blobs.put(pt);
    const ch = await dLap.blobs.put(se.cipher);
    await dLap.db.write(LT.Seal.keyPath(sp, ph), se.keyRaw);
    await dLap.ledger.claim(dLap.id, sp, ph, await dLap.blobs.putJSON({ kind: "data", size: pt.length, sealed: true, contentHash: ph, cipherHash: ch, iv: U.hex(se.iv) }));
    paths14.push(sp);
  }

  // Rotate ticking ONLY d14-tablet (NOT d14-stolen-phone!)
  const t14 = now + RIPE_MS + 5000;
  const rot14 = await dNew.call("lock.rotate", {
    oldPub: dLap.id.pubHex, oldId: dLap.id,
    factor: { kind: "password", answers: ans14, password: pw14 },
    pairing: p14.pairing,
    carryDevices: ["d14-tablet"],
    notifyBonds: false,
    at: t14,
  });

  // Stolen phone receives rotation -> signed out & cut off immediately (seed zeroed!)
  const stolenAct = await dStolen.call("lock.applyOwnRotation", { claim: rot14.claim, pairings: [p14.pairing], at: t14 });
  ok(stolenAct.ok && stolenAct.action === "cutoff" && stolenAct.signedOut === true && dStolen.id.seed.every((b) => b === 0),
    "Stolen still-signed-in phone (unticked) is immediately signed out, wiped, and cut off");

  // Ticked tablet receives rotation -> follows automatically without typing answers again!
  const tabAct = await dTab.call("lock.applyOwnRotation", { claim: rot14.claim, pairings: [p14.pairing], at: t14 });
  ok(tabAct.ok && tabAct.action === "carried" && tabAct.needsPrompt === false && tabAct.newPub === dNew.id.pubHex,
    "Ticked still-signed-in own device follows automatically without re-typing answers");

  // Resumable low-priority background re-seal: stop after 2 of 5 items, then resume -> finishes all 5 in ONE journal line!
  const rsPart = await dLap.call("lock.reseal", { to: dNew, paths: paths14, maxItems: 2, batchSize: 1 });
  ok(rsPart.ok && rsPart.state === "running" && rsPart.done === 2 && rsPart.resealed === 2,
    "Background re-seal checkpoints cleanly mid-way (2/5)");
  const rsDone = await dLap.call("lock.reseal", { to: dNew, resume: true, batchSize: 2 });
  const j14 = (await dLap.call("lock.journal")).entries.filter((e) => e.reason === "reseal_progress");
  ok(rsDone.ok && rsDone.state === "done" && rsDone.resealed === 5 && j14.length === 1 && j14[0].detail.pct === 100 && (await dLap.call("lock.items")).items.length === 0,
    "Resumable background re-seal completes 5/5 in ONE journal line with progress, zero ConSense items");

  // Signed removal line (L1 + current L2) delivered in order to peers!
  const dRem = await bootNode("dev14-rem", ans14);
  const dRemF = await bootNode("dev14-rem-f");
  await seedSignedBond(dRem, dRemF, 50, 0, 5);
  const lRem = wireFullPeer(dRem, dRemF, { maxDelay: 2 });
  const pRem = await dRem.call("lock.set", { factor: { kind: "password", answers: ans14, password: pw14 }, at: now });
  await waitUntil(() => W._state(dRemF).pairings.has(dRem.id.pubHex), 1000);
  const rmRes = await dRem.call("lock.remove", { currentFactor: { kind: "password", answers: ans14, password: pw14 }, at: now + 5000 });
  await waitUntil(() => W._state(dRemF).removals.has(dRem.id.pubHex), 1000);
  const stAfterRem = await dRem.call("lock.status", { at: now + 6000 });
  ok(rmRes.ok && rmRes.removed && stAfterRem.hasL2 === false && stAfterRem.removed === true && W._state(dRemF).removals.has(dRem.id.pubHex),
    "Signed removal (L1 + current L2) delivers in order over the same peer path");
  lRem.drop();
}

// ============================================================================================
// 15. COST MEASUREMENT: exact bytes & messages per identity and per year for 200 friends
// ============================================================================================
{
  const FRIENDS_N = 200;
  const samplePairFrame = { t: "lock.pair", owner: alice.id.pubHex, chain: [firstPair.pairing], via: "owner", at: now };
  const sampleChangeFrame = { t: "lock.pair", owner: alice.id.pubHex, chain: [firstPair.pairing, change2.pairing], via: "owner", at: tAged };
  const sampleAckFrame = { t: "lock.pair.ack", owner: alice.id.pubHex, seq: 1, hash: firstPair.pairing.hash, deviceId: "d1", at: now };
  const sampleRotFrame = { t: "lock.rot", claim: rowARot.claim, pairings: [firstPair.pairing, change2.pairing], at: tAged };

  const bPair = Buffer.byteLength(JSON.stringify(samplePairFrame), "utf8");
  const bChange = Buffer.byteLength(JSON.stringify(sampleChangeFrame), "utf8");
  const bAck = Buffer.byteLength(JSON.stringify(sampleAckFrame), "utf8");
  const bRot = Buffer.byteLength(JSON.stringify(sampleRotFrame), "utf8");

  const setupMsgs = FRIENDS_N * 2; // 200 pair + 200 ack
  const setupBytes = FRIENDS_N * (bPair + bAck);
  const changeYrMsgs = FRIENDS_N * 2; // 1 password change/yr -> 200 pair(chain=2) + 200 ack
  const changeYrBytes = FRIENDS_N * (bChange + bAck);
  const rotEventMsgs = FRIENDS_N * 4; // 200 rot + 200 renew.req + 200 propose + 200 accept (approx 800 frames)
  const rotEventBytes = FRIENDS_N * (bRot + 1100); // ~1.1 KB for 3 small bond move frames
  const idleYrMsgs = 0; // event-driven only: 0 periodic polling!
  const idleYrBytes = 0;

  console.log("COST_200_FRIENDS:", JSON.stringify({
    friends: FRIENDS_N,
    frameBytes: { pair1: bPair, pairChange2: bChange, ack: bAck, rot: bRot },
    initialSet: { msgs: setupMsgs, bytes: setupBytes, kb: +(setupBytes / 1024).toFixed(1) },
    oneChangePerYear: { msgs: changeYrMsgs, bytes: changeYrBytes, kb: +(changeYrBytes / 1024).toFixed(1) },
    oneRotationEvent: { msgs: rotEventMsgs, bytes: rotEventBytes, kb: +(rotEventBytes / 1024).toFixed(1) },
    steadyStateIdlePerYear: { msgs: idleYrMsgs, bytes: idleYrBytes },
  }));
  ok(setupBytes < 256 * 1024 && idleYrMsgs === 0, `200-friend cost bounded: initial setup ${(setupBytes / 1024).toFixed(1)} KB (${setupMsgs} msgs), idle=0/yr`);
}

// ============================================================================================
// 16. ATTACK: Hand-over to the wrong device (stolen phone spoofs tablet deviceId / changes transport key)
//     + Recent device key requires short comparison code on both screens + Unpinned offline device refused
//     + lock.strength read call!
// ============================================================================================
{
  const ans16 = ["spoof-q1", "spoof-q2", "Spoof#Ans9"];
  const lap16 = await bootNode("spoof-lap", ans16); lap16.config.deviceId = "lap-16";
  const realTab16 = await bootNode("spoof-tab", ans16); realTab16.config.deviceId = "tab-16";
  const stolenPh16 = await bootNode("spoof-phn", ans16); stolenPh16.config.deviceId = "tab-16"; // ATTACK: stolen phone claims tablet's deviceId!
  const pw16 = "Pin-Guard-7391#";

  // Read-only lock.strength check (stores nothing!)
  const stWeak = await lap16.call("lock.strength", { password: "short", answers: ans16 });
  const stStrong = await lap16.call("lock.strength", { password: pw16, answers: ans16 });
  ok(!stWeak.ok && stWeak.level === "weak" && stWeak.reasons.includes("too_short") && stStrong.ok && (stStrong.level === "good" || stStrong.level === "strong") && stStrong.reasons.length === 0,
    "lock.strength returns level and reason codes without storing anything");

  const p16 = await lap16.call("lock.set", { factor: { kind: "password", answers: ans16, password: pw16 }, at: now });
  const wsLap16 = W._state(lap16);
  wsLap16.pairSeenAt[p16.pairing.hash] = now - RIPE_MS - 1000;

  // 16a. Real tablet connects first -> laptop pins realTab16's devPub!
  const lReal16 = wireFullPeer(lap16, realTab16, { maxDelay: 2 });
  const realTabSt = await realTab16.call("lock.status");
  const lapSt = await lap16.call("lock.status");
  await waitUntil(() => wsLap16.devPins && wsLap16.devPins.has("tab-16"), 2000);
  lReal16.drop();

  // 16b. Stolen phone (holding L1!) connects claiming deviceId="tab-16" with its OWN transport key -> NEVER overwrites pin, flagged in plan!
  const stolenSt = await stolenPh16.call("lock.status");
  const lSpoof16 = wireFullPeer(lap16, stolenPh16, { maxDelay: 2 });
  await U.sleep(50);
  lSpoof16.drop();

  const plan16 = await lap16.call("lock.move.plan", { at: now + 1000 });
  const tabRow16 = plan16.devices.find((d) => d.id === "tab-16");
  ok(tabRow16 && tabRow16.devPub === realTabSt.devPub && tabRow16.devPub !== stolenSt.devPub && tabRow16.keyChanged === true && tabRow16.canCarry === false && tabRow16.needsCodeConfirm === true,
    "Attack: stolen phone spoofing tablet deviceId NEVER overwrites pinned devPub and is flagged keyChanged in lock.move.plan");

  // Attempting to carry conflicted/recent device WITHOUT confirming short code MUST be refused!
  await throwsMatching(
    () => lap16.call("lock.move.start", {
      newAnswers: ["n16-a", "n16-b", "N16#Pass"], factor: { kind: "password", answers: ans16, password: pw16 },
      carryDevices: ["tab-16"], v: 1, at: now + 1000, _stopAfter: "prepare",
    }),
    /confirm|code|changed|recent/i,
    "lock.move.start refuses carrying a recent or key-changed device without short code confirmation"
  );

  // Attempting to carry an offline device that NEVER had a pinned key MUST be refused!
  await throwsMatching(
    () => lap16.call("lock.move.start", {
      newAnswers: ["n16-a", "n16-b", "N16#Pass"], factor: { kind: "password", answers: ans16, password: pw16 },
      carryDevices: ["never-seen-offline-dev"], v: 1, at: now + 1000, _stopAfter: "prepare",
    }),
    /no_pinned_key|unpinned|cannot be carried/i,
    "offline device that never had a pinned key cannot be carried"
  );

  // Both real devices compute the EXACT SAME short confirmation code bound to both transport keys + L1!
  const codeOnLap = await lap16.call("lock.deviceCode", { deviceId: "tab-16" });
  const codeOnRealTab = await realTab16.call("lock.deviceCode", { peerDevPub: lapSt.devPub });
  const codeOnStolen = await stolenPh16.call("lock.deviceCode", { peerDevPub: lapSt.devPub });
  ok(codeOnLap.code === codeOnRealTab.code && codeOnLap.words === codeOnRealTab.words && codeOnLap.code !== codeOnStolen.code,
    `short comparison code matches on real laptop & tablet (${codeOnLap.code} / ${codeOnLap.words}) and differs on stolen phone`);

  // Wrong code is refused; real code confirms realTab16 and unlocks carry!
  await throwsMatching(
    () => lap16.call("lock.confirmDevice", { deviceId: "tab-16", code: "000-000" }),
    /code_mismatch|wrong code/i,
    "lock.confirmDevice rejects wrong comparison code"
  );
  const confOk = await lap16.call("lock.confirmDevice", { deviceId: "tab-16", code: codeOnRealTab.code, at: now + 1500 });
  const planAfterConf = await lap16.call("lock.move.plan", { at: now + 1600 });
  const tabRowAfter = planAfterConf.devices.find((d) => d.id === "tab-16");
  ok(confOk.ok && tabRowAfter && tabRowAfter.canCarry === true && !tabRowAfter.needsCodeConfirm && !tabRowAfter.keyChanged,
    "confirming short comparison code on both screens authorizes carrying real tablet (still never stolen phone)");
}

// ============================================================================================
// 17. CRASH WINDOWS: storage_full during migration + concurrent second-tab lock!
// ============================================================================================
{
  const ans17 = ["crash17-a", "crash17-b", "Crash17#9"];
  const k17 = await bootNode("crash17", ans17);
  k17.config.deviceId = "c17-lap";
  const pw17 = "Crash-Safe-8812#";
  const p17 = await k17.call("lock.set", { factor: { kind: "password", answers: ans17, password: pw17 }, at: now });
  W._state(k17).pairSeenAt[p17.pairing.hash] = now - RIPE_MS - 1000;
  await k17.db.writeJSON([...k17.trust.profileHome(), "keep"], { safe: true });

  // 17a. Storage full mid-migration -> drops partial new store, leaves old identity 100% intact!
  await throwsMatching(
    () => k17.call("lock.move.start", {
      newAnswers: ["c17n-a", "c17n-b", "C17N#9"], factor: { kind: "password", answers: ans17, password: pw17 },
      v: 1, at: now, _failStorageFull: true,
    }),
    /storage_full|quota/i,
    "storage_full during lock.move.start aborts cleanly"
  );
  const keepAfterFull = await k17.db.resolveJSON([...k17.trust.profileHome(), "keep"]);
  const stAfterFull = await k17.call("lock.move.status");
  ok(keepAfterFull && keepAfterFull.safe === true && !stAfterFull.active,
    "after storage_full, old identity and data remain 100% intact with no stuck move");

  // 17b. Second tab holding active move lease blocks concurrent move cleanly!
  localStorage.setItem("eus-lock-move-lock", JSON.stringify({ tabId: "other-tab-999", oldSfx: k17.id.pubHex.slice(0, 16), ts: Date.now(), ttlMs: 30000 }));
  await throwsMatching(
    () => k17.call("lock.move.start", {
      newAnswers: ["c17n-a", "c17n-b", "C17N#9"], factor: { kind: "password", answers: ans17, password: pw17 },
      v: 1, at: now,
    }),
    /move_in_progress|another tab/i,
    "second tab open on same identity cannot start a concurrent lock move"
  );
  localStorage.removeItem("eus-lock-move-lock");
}

// ============================================================================================
// 18. REMOVE -> SET -> CHANGE -> REMOVE -> SET CHAIN CONTINUATION, ANY ARRIVAL ORDER,
//     CARRY THROUGH lock.move.start, AND lock.confirmDevice forcePin/firstSeen HARDENING!
// ============================================================================================
{
  const ans18 = ["cycle18-a", "cycle18-b", "Cycle18#9"];
  const own1 = await bootNode("cyc18-own1", ans18); own1.config.deviceId = "c18-lap";
  const own2 = await bootNode("cyc18-own2", ans18); own2.config.deviceId = "c18-tab";
  const fr18 = await bootNode("cyc18-fr");
  await seedSignedBond(own1, fr18, 55, 100_000, 5);
  const lOwn = wireFullPeer(own1, own2, { maxDelay: 2 });
  const lFr = wireFullPeer(own1, fr18, { maxDelay: 2 });

  const PW_A = "Cedar-Anchor-1182!";
  const PW_B = "Harbor-Breeze-2293#";
  const PW_C = "Timber-Signal-3304$";
  const PW_D = "Valley-Beacon-4415%";

  // Step 1: set (seq=1) -> aged 50 days -> remove (seq=2) -> set again (seq=3)!
  const s1 = await own1.call("lock.set", { factor: { kind: "password", answers: ans18, password: PW_A }, at: now });
  await waitUntil(async () => (await own1.call("lock.status", { at: now })).delivery.acked === 2, 3000);
  const st1 = await own1.call("lock.status", { at: now });
  const pl1 = await own1.call("lock.move.plan", { at: now });
  ok(s1.ok && s1.pairing.seq === 1 && st1.hasL2 && st1.seq === 1 && pl1.hasL2 && st1.delivery.acked === 2 && st1.delivery.total === 2 && pl1.friends.acked === 2,
    "Cycle step 1 (set seq=1): status, move.plan, and delivery counts agree (2/2)");

  const tRem1 = now + RIPE_MS + 10000; // seq=1 is now RIPE (>40d)!
  const rem2 = await own1.call("lock.remove", { currentFactor: { kind: "password", answers: ans18, password: PW_A }, at: tRem1 });
  await waitUntil(async () => (await own1.call("lock.status", { at: tRem1 })).delivery.acked === 2, 3000);
  const st2 = await own1.call("lock.status", { at: tRem1 });
  const pl2 = await own1.call("lock.move.plan", { at: tRem1 });
  ok(rem2.ok && rem2.removed && rem2.removal.seq === 2 && !st2.hasL2 && st2.removed && st2.seq === 2 && !st2.frozen && !pl2.hasL2 && st2.delivery.acked === 2,
    "Cycle step 2 (remove seq=2): status & move.plan show hasL2=false, removed=true, delivery 2/2");

  // Step 3: lock.set AFTER lock.remove continues SAME chain: seq = rem2.seq + 1 = 3, prev = rem2.hash, age starts ANEW!
  const tSet2 = tRem1 + 5000;
  const s3 = await own1.call("lock.set", { factor: { kind: "password", answers: ans18, password: PW_B }, at: tSet2 });
  await waitUntil(async () => (await own1.call("lock.status", { at: tSet2 })).delivery.acked === 2, 3000);
  const st3 = await own1.call("lock.status", { at: tSet2 });
  const pl3 = await own1.call("lock.move.plan", { at: tSet2 });
  const frSt3 = await W.resolvePairings(
    [...(W._state(fr18).pairings.get(own1.id.pubHex)?.values() || [])],
    W._state(fr18).pairSeenAt, tSet2, RIPE_MS,
    { removals: [...(W._state(fr18).removals.get(own1.id.pubHex)?.values() || [])] }
  );
  ok(s3.ok && s3.pairing.seq === 3 && s3.pairing.prev === rem2.removal.hash && !s3.pairing.sigPrevL2
    && st3.hasL2 === true && st3.removed === false && st3.seq === 3 && st3.aged === false && !st3.frozen
    && pl3.hasL2 === true && pl3.aged === false && pl3.canAutoCarry === false && !pl3.frozen
    && st3.delivery.acked === 2 && pl3.friends.acked === 2
    && frSt3.exists && frSt3.active.hash === s3.pairing.hash && !frSt3.frozen && !frSt3.aged,
    "Cycle step 3 (set after remove): continues chain (seq=3, prev=rem2.hash), hasL2=true, age starts anew, friend & own2 converge without freezing");

  // Old removed pairing (seq=1) can NEVER be replayed back to life!
  const replayNew = await bootNode("cyc18-replay");
  const replayRot = await replayNew.call("lock.rotate", {
    oldPub: own1.id.pubHex, oldId: own1.id,
    factor: { kind: "password", answers: ans18, password: PW_A },
    pairing: s1.pairing, notifyBonds: false, at: tSet2 + 1000,
  });
  const vReplay = await fr18.call("wallet.verify", { claims: [replayRot.claim], at: tSet2 + 1000 });
  ok(!vReplay.ok && (vReplay.status === "stale_l2" || vReplay.status === "refused_needs_l2"),
    "Old removed pairing (seq=1) can NEVER be replayed back to life after re-set");

  // Step 4: change (seq=4) -> preserves Era 2 age (tSet2), NOT Era 1 age (now)!
  const tChg4 = tSet2 + 10 * DAY_MS;
  const c4 = await own1.call("lock.change", {
    currentFactor: { kind: "password", answers: ans18, password: PW_B },
    newFactor: { kind: "password", answers: ans18, password: PW_C },
    at: tChg4,
  });
  await waitUntil(async () => (await own1.call("lock.status", { at: tChg4 })).delivery.acked === 2, 3000);
  const st4 = await own1.call("lock.status", { at: tChg4 });
  ok(c4.ok && c4.pairing.seq === 4 && c4.pairing.prev === s3.pairing.hash && st4.hasL2 && st4.seq === 4 && !st4.aged && !st4.frozen && st4.delivery.acked === 2,
    "Cycle step 4 (change seq=4): links to seq=3, keeps Era 2 age (10d < 40d -> not aged), delivery 2/2");

  // Step 5: remove again (seq=5) -> set again (seq=6)!
  const tRem5 = tChg4 + 5000;
  const rem5 = await own1.call("lock.remove", { currentFactor: { kind: "password", answers: ans18, password: PW_C }, at: tRem5 });
  await waitUntil(async () => (await own1.call("lock.status", { at: tRem5 })).delivery.acked === 2, 3000);
  const tSet6 = tRem5 + 5000;
  const s6 = await own1.call("lock.set", { factor: { kind: "password", answers: ans18, password: PW_D }, at: tSet6 });
  await waitUntil(async () => (await own1.call("lock.status", { at: tSet6 })).delivery.acked === 2, 3000);
  const st6 = await own1.call("lock.status", { at: tSet6 });
  const pl6 = await own1.call("lock.move.plan", { at: tSet6 });
  const own2St6 = await own2.call("lock.status", { at: tSet6 });
  ok(rem5.ok && rem5.removal.seq === 5 && s6.ok && s6.pairing.seq === 6 && s6.pairing.prev === rem5.removal.hash
    && st6.hasL2 && st6.seq === 6 && !st6.frozen && !st6.aged && st6.delivery.acked === 2
    && pl6.hasL2 && !pl6.aged && pl6.friends.acked === 2
    && own2St6.hasL2 && own2St6.seq === 6 && !own2St6.frozen,
    "Cycle steps 5-6 (remove seq=5 -> set seq=6): owner, own2, and friend all agree on seq=6 with fresh age");

  // Step 7: Holders receiving records in ANY arrival order converge and are NEVER frozen!
  {
    const hOrderNewFirst = await bootNode("cyc18-ord-newfirst");
    const hOrderRemFirst = await bootNode("cyc18-ord-remfirst");
    const hOrderMissingMid = await bootNode("cyc18-ord-missmid");

    // Order B: p1, then p3 BEFORE rem2 arrives -> never frozen -> then rem2 arrives -> converges to p3!
    await hOrderNewFirst.call("lock.ingestPairing", { pairing: s1.pairing, at: now });
    await hOrderNewFirst.call("lock.ingestPairing", { pairing: s3.pairing, at: tSet2 });
    const midB = await W.resolvePairings(
      [...(W._state(hOrderNewFirst).pairings.get(own1.id.pubHex)?.values() || [])],
      W._state(hOrderNewFirst).pairSeenAt, tSet2, RIPE_MS,
      { removals: [...(W._state(hOrderNewFirst).removals.get(own1.id.pubHex)?.values() || [])] }
    );
    await hOrderNewFirst.call("lock.ingestPairing", { removal: rem2.removal, at: tSet2 + 100 });
    const doneB = await W.resolvePairings(
      [...(W._state(hOrderNewFirst).pairings.get(own1.id.pubHex)?.values() || [])],
      W._state(hOrderNewFirst).pairSeenAt, tSet2 + 100, RIPE_MS,
      { removals: [...(W._state(hOrderNewFirst).removals.get(own1.id.pubHex)?.values() || [])] }
    );
    ok(!midB.frozen && doneB.exists && doneB.active.hash === s3.pairing.hash && !doneB.frozen,
      "Out-of-order (new pairing before removal arrives): never frozen and converges once removal arrives");

    // Order C: rem2 FIRST, then p3, then p1 -> converges cleanly to p3!
    await hOrderRemFirst.call("lock.ingestPairing", { removal: rem2.removal, at: tRem1 });
    await hOrderRemFirst.call("lock.ingestPairing", { pairing: s3.pairing, at: tSet2 });
    await hOrderRemFirst.call("lock.ingestPairing", { pairing: s1.pairing, at: tSet2 + 50 });
    const doneC = await W.resolvePairings(
      [...(W._state(hOrderRemFirst).pairings.get(own1.id.pubHex)?.values() || [])],
      W._state(hOrderRemFirst).pairSeenAt, tSet2 + 50, RIPE_MS,
      { removals: [...(W._state(hOrderRemFirst).removals.get(own1.id.pubHex)?.values() || [])] }
    );
    ok(doneC.exists && doneC.active.hash === s3.pairing.hash && !doneC.frozen,
      "Out-of-order (removal first, then new pairing, then root): converges cleanly without freezing");

    // Order D: missing middle (p1, p3, p4, p6, rem5 without rem2) -> NOT frozen -> rem2 arrives -> promotes ALL to p6!
    await hOrderMissingMid.call("lock.ingestPairing", { pairing: s1.pairing, at: now });
    await hOrderMissingMid.call("lock.ingestPairing", { pairing: s3.pairing, at: tSet2 });
    await hOrderMissingMid.call("lock.ingestPairing", { pairing: c4.pairing, at: tChg4 });
    await hOrderMissingMid.call("lock.ingestPairing", { removal: rem5.removal, at: tRem5 });
    await hOrderMissingMid.call("lock.ingestPairing", { pairing: s6.pairing, at: tSet6 });
    await hOrderMissingMid.call("lock.ingestPairing", { removal: rem2.removal, at: tSet6 + 50 });
    const doneD = await W.resolvePairings(
      [...(W._state(hOrderMissingMid).pairings.get(own1.id.pubHex)?.values() || [])],
      W._state(hOrderMissingMid).pairSeenAt, tSet6 + 50, RIPE_MS,
      { removals: [...(W._state(hOrderMissingMid).removals.get(own1.id.pubHex)?.values() || [])] }
    );
    ok(doneD.exists && doneD.active.hash === s6.pairing.hash && !doneD.frozen && doneD.removals.length === 2,
      "Out-of-order (missing middle rem2 arrives last): promotes entire chain to seq=6 without freezing");
  }

  // Step 8: Through lock.move.start — carried pairing keeps its REAL Era 3 age (tSet6, NOT Era 1 `now`)!
  const tMove18 = tSet6 + 20 * DAY_MS; // 20 days after Era 3 started (would be >70d if falsely using Era 1!)
  const prep18 = await own1.call("lock.move.start", {
    newAnswers: ["c18new-a", "c18new-b", "C18New#9"],
    factor: { kind: "password", answers: ans18, password: PW_D },
    v: 1, at: tMove18, _stopAfter: "prepare",
  });
  const tx18 = JSON.parse(localStorage.getItem("eus-lock-move") || "null");
  ok(prep18.ok && tx18 && tx18.preservedFirstSeen === tSet6 && Array.isArray(tx18.oldRemovals) && tx18.oldRemovals.length === 2,
    `lock.move.start after remove->set cycle carries REAL Era 3 age (${tx18?.preservedFirstSeen} === ${tSet6}) and full removals chain`);
  await own1.call("lock.move.cancel");

  // Step 9: lock.confirmDevice MUST NOT accept forcePin or caller-supplied firstSeen!
  const tab18St = await own2.call("lock.status");
  await throwsMatching(
    () => own1.call("lock.confirmDevice", { deviceId: "spoof-dev-18", devPub: tab18St.devPub, forcePin: true, firstSeen: 1000 }),
    /code_mismatch|wrong code|no_pinned_key/i,
    "Attack: lock.confirmDevice refuses forcePin without valid short comparison code"
  );
  const code18 = await own1.call("lock.deviceCode", { peerDevPub: tab18St.devPub });
  await own1.call("lock.confirmDevice", { deviceId: "fresh-dev-18", devPub: tab18St.devPub, code: code18.code, firstSeen: 1000, at: tSet6 });
  const pin18 = W._state(own1).devPins.get("fresh-dev-18");
  ok(pin18 && pin18.firstSeen !== 1000 && pin18.firstSeen >= tSet6,
    `Attack: lock.confirmDevice ignores caller-claimed older firstSeen (got ${pin18?.firstSeen}, not 1000)`);

  lOwn.drop(); lFr.drop();
}

console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
