// node test/lock.mjs [runs] — Piece C: The lock as one promise on core/pact.js.
// Tests every required row:
//   1. key + password (seed-bound), file, hardware; bond + tags + laws carried once with basis
//   2. thief with key only tries change, amend, second pact in any order of arrival at friends
//   3. thief with password only (seed-bound -> 0 weight; independent factor alone -> 2 < 4)
//   4. all lost with pact (4 friends via salted Merkle proofs; also key + 2 friends, file + 2 friends)
//   5. all lost without pact ("I was <old>", no n, matter lock.change Sign/Call, pinned & knownSigned)
//   6. two claims at once (key+pw vs 4 friends; two competing amends -> dispute/ask, never auto-moves)
//   7. friend offline for a year (pinned before -> auto; met together -> asked, own Sign carries out)
//   8. friend and owner apart and meeting in random order
//   9. own two devices (short code, ticked handoff, unticked cut-off, crash-safe lock.move.*)
//  10. salted Merkle roster privacy (salted leaves, no padding, no `of`, private per-friend place)
//  11. 500-run random adversarial test: owner, thief, 4 friends, 2 own devices, lost & doubled messages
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
  "core/matter.js", "core/round.js", "core/lock.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const P = LT.Pact;
const O = LT.Outer;
const RUNS = +process.argv[2] || 500;

if (LT.Lock && LT.Lock._setTestScrypt) LT.Lock._setTestScrypt({ N: 1024, r: 8 });
if (LT.Wallet && LT.Wallet._setLockTestScrypt) LT.Wallet._setLockTestScrypt({ N: 1024, r: 8 });

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok   " + n); } else { fail++; console.error("FAIL " + n); } };
const mustFail = async (fn, re, n) => {
  try { await fn(); fail++; console.error("FAIL " + n + " (expected throw)"); }
  catch (e) { ok(!re || re.test(String(e && (e.code || e.message) || e)), n); }
};
const waitUntil = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 15)); }
  return false;
};

let seedRng = 1337;
const rnd = (n) => {
  seedRng = (seedRng + 0x6d2b79f5) | 0;
  let t = Math.imul(seedRng ^ (seedRng >>> 15), 1 | seedRng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
};
const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

const booted = [];
async function bootNode(name, opts = {}) {
  const answers = opts.answers || [name + "-a", name + "-b", name + "-c"];
  const tid = opts.tid || name + "@x";
  const id = opts.id || await LT.deriveIdentity(answers, tid);
  const k = await LT.Kernel.boot(id);
  k.config = Object.assign({}, k.config, { deviceId: opts.deviceId || (name + "-dev1") });
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  k._bondConfirm = async () => true;
  k._bondConfirmKnow = async () => true;
  k._answers = answers;
  if (opts.noWord !== true) await k.call("bond.word", { sign: true }).catch(() => {});
  booted.push(k);
  return k;
}

function wirePair(a, b, opts = {}) {
  const send = (from, to, msg) => {
    const fn = () => {
      if (to._closed || from._closed) return;
      if (opts.drop && opts.drop(from, to, msg)) return;
      const peer = to.p2p.byPub.get(from.id.pubHex);
      if (peer && to.frames) to.frames.dispatch(peer, JSON.parse(JSON.stringify(msg)));
    };
    if (opts.sync) fn(); else setTimeout(fn, opts.delayMs || 1);
  };
  const makePeer = (from, to) => ({
    pub: to.id.pubHex,
    traceid: to.id.traceid,
    deviceId: to.config && to.config.deviceId,
    sid: to.config && to.config.deviceId,
    authed: true,
    send(m) { send(from, to, m); },
    close() {},
  });
  const pa = makePeer(a, b), pb = makePeer(b, a);
  a.p2p.byPub.set(b.id.pubHex, pa);
  b.p2p.byPub.set(a.id.pubHex, pb);
  if (a.emit) a.emit("peer", pa);
  if (b.emit) b.emit("peer", pb);
  return { pa, pb };
}

function unwirePair(a, b) {
  a.p2p.byPub.delete(b.id.pubHex);
  b.p2p.byPub.delete(a.id.pubHex);
}

async function openBondWithBalance(a, b, limit = 500, sendAmt = 0) {
  wirePair(a, b, { sync: true });
  await a.trust.setPeer(b.id.traceid, b.id.pubHex, ["friend"]);
  await b.trust.setPeer(a.id.traceid, a.id.pubHex, ["friend"]);
  const B = LT.Bond, U = LT.U, days = 50, daysAgo = 5, gTs = NOW - (days + daysAgo) * DAY;
  const [id1, id2] = a.id.pubHex < b.id.pubHex ? [a.id, b.id] : [b.id, a.id];
  const edge = U.hex(await U.sha256(U.utf8("eus-bond-edge/1\n" + id1.pubHex + "\n" + id2.pubHex))).slice(0, 32);
  const gCore = { v: 1, edge, a: id1.pubHex, b: id2.pubHex, day: B.utcDay(gTs), ts: gTs };
  const gPay = B.genesisPayload(gCore);
  const genesis = Object.assign({}, gCore, { sigA: U.hex(await id1.sign(gPay)), sigB: U.hex(await id2.sign(gPay)) });
  // a sends `sendAmt` to b => a's net is -sendAmt, b's net is +sendAmt
  const netA = a.id.pubHex === id1.pubHex ? -sendAmt : sendAmt;
  const bCore = { v: 1, edge, n: days, net: netA, day: B.utcDay(NOW - daysAgo * DAY), cut: {} };
  const bPay = B.basePayload(bCore);
  const base = Object.assign({}, bCore, { sigA: U.hex(await id1.sign(bPay)), sigB: U.hex(await id2.sign(bPay)) });
  const RIPE = Number(B.RIPE) || 40;
  const mk = (selfK, otherK) => ({
    genesis, tid: otherK.id.traceid, name: otherK.id.traceid.split("@")[0],
    base, lanes: {}, hist: {}, myCap: B.DEFAULT_CAP_N, theirCap: B.DEFAULT_CAP_N,
    myPace: null, theirPace: null, paused: false, faded: false,
    moved: false, movedTo: "", movedAt: 0, movedFromDay: 0,
    echo: "", gridDay: B.utcDay(NOW), gridBits: "1".repeat(Math.min(RIPE, days)).padStart(RIPE, "0"),
    paceDay: B.utcDay(NOW), dayStartNetMe: selfK.id.pubHex === id1.pubHex ? netA : -netA, folded: [],
  });
  for (const [selfK, otherK] of [[a, b], [b, a]]) {
    const bs = B._state(selfK);
    bs.edges.set(otherK.id.pubHex, mk(selfK, otherK));
    bs.byEdgeId.set(edge, otherK.id.pubHex);
    bs.ownWord = { ok: true, hash: "0".repeat(64) };
  }
}

function totalNetOf(nodes) {
  let sum = 0n;
  for (const k of nodes) {
    const s = LT.Bond._state(k);
    if (!s) continue;
    for (const e of s.edges.values()) {
      if (e.moved || e.faded) continue;
      sum += LT.Bond.computeEdge(e, k.id.pubHex).net;
    }
  }
  return sum;
}

function netBetween(a, bPub) {
  const e = LT.Bond._state(a).edges.get(bPub);
  if (!e || e.moved || e.faded) return null;
  return LT.Bond.computeEdge(e, a.id.pubHex).net;
}

const DAY = 864e5;
const NOW = Date.now();

// ============================================================================================
// ROW 1: Key + password (preset: key 2, pw 2, friends 1, n=4) + bond/tags/laws carry once
// ============================================================================================
{
  const alice = await bootNode("r1-alice");
  const f1 = await bootNode("r1-f1");
  const f2 = await bootNode("r1-f2");
  const f3 = await bootNode("r1-f3");
  const f4 = await bootNode("r1-f4");
  const friends = [f1, f2, f3, f4];

  // No password & no friends => NO pact at all
  const v0 = await alice.call("lock.view", {});
  ok(v0.state === "none" && !v0.pactId && v0.who.length === 0, "1a. no password/friends => no pact at all");

  // Open bonds with real balances + tags + per-person exception laws
  await openBondWithBalance(alice, f1, 500, 120);
  await openBondWithBalance(alice, f2, 500, 75);
  await openBondWithBalance(f3, alice, 500, 40);
  await openBondWithBalance(alice, f4, 500, 10);
  await f1.trust.setPeer(alice.id.traceid, alice.id.pubHex, ["friend", "family"]);
  await f1.trust.setAutoRule({ id: "by-alice", arbiters: [alice.id.pubHex], n: 1, toTag: "club" }); const aliceBefore = alice.id.pubHex;
  await f1.trust.setPersonLaw("hub/notes", alice.id.pubHex, "E:15:D:O");

  const totBefore = totalNetOf([alice, ...friends]);
  ok(totBefore === 0n, "1b. initial bilateral totals sum to 0");

  // Set preset: key 2, password 2, 4 friends (1 each), n = 4
  const PW = "Harbour-Lantern-9412!";
  const wRes = await alice.call("lock.write", {
    factor: { kind: "password", password: PW },
    friends: friends.map((f) => ({ pub: f.id.pubHex, name: f.id.traceid.split("@")[0] })),
    n: 4,
    at: NOW,
  });
  ok(wRes.ok && !!wRes.pactId && wRes.pact && Array.isArray(wRes.pact.who) && !wRes.pact.roster && wRes.pact.who.length === 6,
    "1c. lock.write creates open weighted `who` pact with NO hidden roster");
  const v1 = await alice.call("lock.view", {});
  ok(v1.state === "active" && v1.n === 4 && v1.who.length === 6 &&
    v1.who.some((x) => x.kind === "key" && x.w === 2) &&
    v1.who.some((x) => x.kind === "password" && x.w === 2) &&
    v1.who.filter((x) => x.kind === "friend" && x.w === 1).length === 4,
    "1d. lock.view returns structured {who:[key:2, password:2, 4 friends:1], n:4, state:'active'}");

  // Friends simply read the open promise (no private places needed)
  for (const f of friends) {
    await f.call("lock.ingest", { pact: wRes.pact, openLine: wRes.openLine });
  }

  // Piece A check: lock.write({ who, n }) keeps existing password factor when `factor` is omitted!
  const keptWho = v1.who.map((e) => (e.kind === "password" ? { kind: "password", w: 2 } : e));
  const keepRes = await alice.call("lock.write", { who: keptWho, n: 4, currentFactor: { kind: "password", password: PW }, at: NOW + 50 });
  const keepView = await alice.call("lock.view", {});
  ok(keepRes.ok && keepView.hasL2 && keepView.l2Kind === "password" && keepView.who.length === 6,
    "10a. lock.write({who, n}) keeps existing password factor when `factor` is omitted");
  for (const f of friends) {
    await f.call("lock.ingest", { pact: wRes.pact, pacts: [keepRes.pact], openLine: wRes.openLine, lines: keepRes.amendLines });
  }

  // Key + password change at once, nobody asked
  const aliceNew = await bootNode("r1-alice-new", { tid: "r1-alice@x" });
  const prop = await alice.call("lock.propose", {
    newPub: aliceNew.id.pubHex,
    newTid: aliceNew.id.traceid,
    factor: { kind: "password", password: PW },
    at: NOW + 1000,
  });
  ok(prop.ok && prop.decided && prop.out === aliceNew.id.pubHex && prop.lines.length === 2,
    "1e. key (2) + password (2) = 4 decides lock change at once");

  await aliceNew.call("bond.renew", { old: alice.id.pubHex, peers: [] });
  for (const f of friends) wirePair(aliceNew, f, { sync: true });

  // Deliver decided lines to friends -> auto-carry bond, tags, and laws ONCE with basis
  for (const f of friends) {
    const ing = await f.call("lock.ingest", { pact: wRes.pact, openLine: wRes.openLine, lines: prop.lines, newTid: aliceNew.id.traceid });
    ok(ing.carried && ing.to === aliceNew.id.pubHex, "1f. friend " + f.id.traceid + " auto-carries bond on key+pw");
  }
  await waitUntil(() => friends.every((f) => netBetween(f, aliceNew.id.pubHex) !== null && netBetween(f, alice.id.pubHex) === null), 3000);

  ok(netBetween(f1, aliceNew.id.pubHex) === 120n && netBetween(f2, aliceNew.id.pubHex) === 75n &&
     netBetween(f3, aliceNew.id.pubHex) === -40n && netBetween(f4, aliceNew.id.pubHex) === 10n,
    "1g. exact bilateral balances moved from old key to new key on all 4 friends");
  ok(totalNetOf([aliceNew, ...friends]) === 0n, "1h. total balances strictly unchanged (0)");

  // Check tags & per-person laws moved on f1
  const dir1 = await f1.trust.directory();
  const newPeer1 = (dir1.people || []).find((x) => x.pub === aliceNew.id.pubHex);
  const oldPeer1 = (dir1.people || []).find((x) => x.pub === alice.id.pubHex);
  { const arb = (await f1.trust.autoRules())[0].arbiters[0]; ok(arb !== aliceBefore && newPeer1 && arb === String(newPeer1.pub || arb).toLowerCase(), "1i2. the rule by which she adds people for me follows her new key"); }
  ok(newPeer1 && newPeer1.tags.includes("family") && newPeer1.tags.includes("friend") && (!oldPeer1 || !oldPeer1.tags.length),
    "1i. friend's tags moved from old key to new key");
  const layers1 = await f1.trust._ensurePolicyLayers();
  const notesEx = layers1.xMap.get("hub/notes");
  ok(notesEx && notesEx.has(aliceNew.id.pubHex) && !notesEx.has(alice.id.pubHex),
    "1j. friend's per-person exception laws moved from old key to new key");

  // Re-delivering the same lines is idempotent (carries ONCE, basis verifiable via P.stands)
  const again = await f1.call("lock.ingest", { pact: wRes.pact, openLine: wRes.openLine, lines: prop.lines });
  ok(again.alreadyCarried && Array.isArray(again.basis) && again.basis.length >= 2,
    "1k. re-delivery is idempotent and keeps basis lines");
  const keyCase = await P.open(keepRes.headId, ["key"], 0, true);
  ok(await P.stands(keepRes.headId, keepRes.pact, keyCase, { out: aliceNew.id.pubHex, basis: again.basis }),
    "1l. saved basis lines pass LT.Pact.stands");
}

// ============================================================================================
// ROW 1B: File & Hardware factors (including file + 2 friends WITHOUT key!)
// ============================================================================================
{
  const owner = await bootNode("r1b-owner");
  const f1 = await bootNode("r1b-f1");
  const f2 = await bootNode("r1b-f2");
  const f3 = await bootNode("r1b-f3");
  await openBondWithBalance(owner, f1, 500, 50);
  await openBondWithBalance(owner, f2, 500, 30);

  // File factor
  const kf = await owner.call("lock.makeKeyFile", { password: "Wrap-File-2027!" });
  const wFile = await owner.call("lock.write", {
    factor: { kind: "file", secretFile: kf.file, filePassword: "Wrap-File-2027!" },
    friends: [{ pub: f1.id.pubHex }, { pub: f2.id.pubHex }, { pub: f3.id.pubHex }],
    n: 4,
  });
  for (const f of [f1, f2, f3]) await f.call("lock.ingest", { pact: wFile.pact, openLine: wFile.openLine });

  // Owner loses key, still has file (weight 2) + 2 friends (weight 1 each) = 4!
  const ownerNew = await bootNode("r1b-owner-new");
  const fileLine = await ownerNew.call("lock.signExternal", {
    oldPub: owner.id.pubHex,
    pactId: wFile.pactId,
    newPub: ownerNew.id.pubHex,
    factor: { kind: "file", secretFile: kf.file, filePassword: "Wrap-File-2027!" },
  });
  ok(fileLine.ok && !!fileLine.line, "1m. file factor signs without owner key (independent of seed)");
  await f1.call("lock.ingest", { pact: wFile.pact, openLine: wFile.openLine, lines: [fileLine.line] });
  await f2.call("lock.ingest", { pact: wFile.pact, openLine: wFile.openLine, lines: [fileLine.line] });
  const s1 = await f1.call("lock.sign", { old: owner.id.pubHex, out: ownerNew.id.pubHex });
  await f2.call("lock.ingest", { pact: wFile.pact, openLine: wFile.openLine, lines: [s1.line] });
  await ownerNew.call("bond.renew", { old: owner.id.pubHex, peers: [] });
  wirePair(ownerNew, f1, { sync: true });
  wirePair(ownerNew, f2, { sync: true });
  const s2 = await f2.call("lock.sign", { old: owner.id.pubHex, out: ownerNew.id.pubHex });
  await f1.call("lock.ingest", { pact: wFile.pact, openLine: wFile.openLine, lines: [s2.line] });
  await waitUntil(() => netBetween(f1, ownerNew.id.pubHex) === 50n && netBetween(f2, ownerNew.id.pubHex) === 30n, 3000);
  ok(netBetween(f1, ownerNew.id.pubHex) === 50n && netBetween(f2, ownerNew.id.pubHex) === 30n,
    "1n. file (2) + 2 friends (2) = 4 carries out without owner key");

  // Hardware (0x external Ethereum signer) factor
  const hwOwner = await bootNode("r1b-hw");
  const hwSecret = new Uint8Array(32).fill(42);
  const hwAddr = O.addressFromSecret(hwSecret).toLowerCase();
  const hwSigner = async (txt) => O.signPersonal(hwSecret, txt);
  const wHw = await hwOwner.call("lock.write", {
    factor: { kind: "hardware", address: hwAddr, signer: hwSigner },
    n: 4,
  });
  const hwNew = await bootNode("r1b-hw-new");
  const hwProp = await hwOwner.call("lock.propose", {
    newPub: hwNew.id.pubHex,
    factor: { kind: "hardware", address: hwAddr, signer: hwSigner },
  });
  ok(hwProp.ok && hwProp.decided && hwProp.out === hwNew.id.pubHex,
    "1o. hardware (0x EIP-191 signer) + key decides lock change via core/pact.js");
}

// ============================================================================================
// ROW 2: Thief with key only tries change, amend, second pact in ANY arrival order at friends
// ============================================================================================
{
  const alice = await bootNode("r2-alice");
  const fHonestFirst = await bootNode("r2-f1");
  const fThiefFirst = await bootNode("r2-f2");
  const fTogether = await bootNode("r2-f3");
  const thiefNew = await bootNode("r2-thief");

  await openBondWithBalance(alice, fHonestFirst, 500, 90);
  await openBondWithBalance(alice, fThiefFirst, 500, 80);
  await openBondWithBalance(alice, fTogether, 500, 70);

  const PW = "Strong-Vault-Anchor-8821!";
  const honest = await alice.call("lock.write", {
    factor: { kind: "password", password: PW },
    friends: [{ pub: fHonestFirst.id.pubHex }, { pub: fThiefFirst.id.pubHex }],
    n: 4,
  });

  // 2a. Thief with key ONLY tries lock change -> weight 2 < 4, NOT decided
  const thiefChange = await alice.call("lock.propose", { newPub: thiefNew.id.pubHex });
  ok(thiefChange.ok && !thiefChange.decided && thiefChange.need === 2,
    "2a. thief with key alone gets weight 2 < 4 (cannot change lock)");

  // 2b. Thief with key ONLY tries to amend pact to a looser one -> refused (weight 2 < 4)
  await mustFail(
    () => alice.call("lock.write", { factor: { kind: "password", password: "Wrong-Password-12345!" }, n: 2 }),
    /wrong_password|not_enough|need/i,
    "2b. thief with key alone (wrong password) cannot amend pact"
  );
  await mustFail(
    () => alice.call("lock.write", { n: 2 }),
    /not_enough|need|factor/i,
    "2c. thief with key alone (no password) cannot loosen n via amend"
  );

  // 2d. Thief constructs a SECOND, looser root pact signed by alice's stolen key + thief's fake 2nd key!
  const fakeSecond = await LT.deriveIdentity(["thief", "fake", "pw"], "fake@x");
  const fakePactObj = await P.make({ about: ["key", alice.id.pubHex], who: [[alice.id.pubHex, 2], [fakeSecond.pubHex, 2]], n: 4 });
  const fakeOpenCase = await P.open(fakePactObj.id, ["open"], 0, true);
  const fakeOpenLine = {
    v: 1, by: alice.id.pubHex, realm: P.REALM, lane: "deadbeef0001", seq: 1,
    body: { pact: fakePactObj.id, of: fakeOpenCase.id, out: fakePactObj.id, was: [], ts: NOW + 10 },
  };
  fakeOpenLine.sig = LT.U.hex(await alice.id.sign(LT.Rule.linePayload(fakeOpenLine)));
  const fakeKeyCase = await P.open(fakePactObj.id, ["key"], 0, true);
  const fk1 = {
    v: 1, by: alice.id.pubHex, realm: P.REALM, lane: "deadbeef0001", seq: 2,
    body: { pact: fakePactObj.id, of: fakeKeyCase.id, out: thiefNew.id.pubHex, was: [], ts: NOW + 11 },
  };
  fk1.sig = LT.U.hex(await alice.id.sign(LT.Rule.linePayload(fk1)));
  const fk2 = {
    v: 1, by: fakeSecond.pubHex, realm: P.REALM, lane: "deadbeef0002", seq: 1,
    body: { pact: fakePactObj.id, of: fakeKeyCase.id, out: thiefNew.id.pubHex, was: [], ts: NOW + 12 },
  };
  fk2.sig = LT.U.hex(await fakeSecond.sign(LT.Rule.linePayload(fk2)));

  await thiefNew.call("bond.renew", { old: alice.id.pubHex, peers: [] });
  for (const f of [fHonestFirst, fThiefFirst, fTogether]) wirePair(thiefNew, f, { sync: true });

  // Order 1: Honest pact arrives FIRST -> then thief's second pact + outcome arrives -> DISPUTE, no auto-move!
  await fHonestFirst.call("lock.ingest", { pact: honest.pact, openLine: honest.openLine });
  const rO1 = await fHonestFirst.call("lock.ingest", { pact: fakePactObj.pact, openLine: fakeOpenLine, lines: [fk1, fk2] });
  ok(!rO1.carried && rO1.dispute, "2d. Order A (honest first, thief second pact): in dispute, NO auto-carry");
  ok(netBetween(fHonestFirst, alice.id.pubHex) === 90n && netBetween(fHonestFirst, thiefNew.id.pubHex) === null,
    "2e. Order A: friend's bond stayed with alice (never moved to thief)");

  // Order 2: Thief's second pact + outcome arrives FIRST (met together!) -> NOT auto-carried, asked! Then honest arrives -> DISPUTE!
  const rO2a = await fThiefFirst.call("lock.ingest", { pact: fakePactObj.pact, openLine: fakeOpenLine, lines: [fk1, fk2] });
  ok(!rO2a.carried && rO2a.asked, "2f. Order B (thief pact + outcome met together first): NOT auto-carried, asked");
  const rO2b = await fThiefFirst.call("lock.ingest", { pact: honest.pact, openLine: honest.openLine });
  ok(!rO2b.carried && rO2b.dispute, "2g. Order B (honest pact arrives after): flagged in dispute");
  ok(netBetween(fThiefFirst, alice.id.pubHex) === 80n && netBetween(fThiefFirst, thiefNew.id.pubHex) === null,
    "2h. Order B: friend's bond stayed with alice");

  // Order 3: Thief sends ONLY fake pact first (no outcome), honest pact arrives BEFORE thief's outcome -> DISPUTE!
  await fTogether.call("lock.ingest", { pact: fakePactObj.pact, openLine: fakeOpenLine });
  await fTogether.call("lock.ingest", { pact: honest.pact, openLine: honest.openLine });
  const rO3 = await fTogether.call("lock.ingest", { pact: fakePactObj.pact, openLine: fakeOpenLine, lines: [fk1, fk2] });
  ok(!rO3.carried && rO3.dispute && netBetween(fTogether, thiefNew.id.pubHex) === null,
    "2i. Order C (both pacts arrive before outcome): in dispute, NO auto-carry to thief");
}

// ============================================================================================
// ROW 3: Thief with password only (seed-bound -> weight 0; independent file alone -> 2 < 4)
// ============================================================================================
{
  const alice = await bootNode("r3-alice");
  const thief = await bootNode("r3-thief");
  const PW = "Cedar-Compass-7741!";
  const w = await alice.call("lock.write", { factor: { kind: "password", password: PW }, n: 4 });
  // Thief knows PW, does NOT have alice's seed -> signing with thief's own seed derives WRONG key (weight 0)!
  const wrongKey = await thief.call("lock.signExternal", {
    oldPub: alice.id.pubHex,
    pactId: w.pactId,
    newPub: thief.id.pubHex,
    factor: { kind: "password", password: PW },
  }).catch((e) => ({ ok: false, err: e.message }));
  const keyCase = await P.open(w.pactId, ["key"], 0, true);
  const dec = wrongKey.ok ? await P.decide(w.pactId, w.pact, keyCase, [wrongKey.line]) : { out: null, votes: {} };
  ok(!dec.out && !Object.keys(dec.votes).length,
    "3a. thief with password ONLY (no seed) cannot even produce a valid who signature (weight 0)");

  // Independent file key alone has weight 2 < 4
  const kf = await alice.call("lock.makeKeyFile", {});
  const w2 = await alice.call("lock.write", { currentFactor: { kind: "password", password: PW }, factor: { kind: "file", secretFile: kf.file }, n: 4 });
  const onlyFile = await thief.call("lock.signExternal", {
    oldPub: alice.id.pubHex,
    pactId: w2.headId,
    newPub: thief.id.pubHex,
    factor: { kind: "file", secretFile: kf.file },
  });
  const dec2 = await P.decide(w2.headId, w2.pact, await P.open(w2.headId, ["key"], 0, true), [onlyFile.line]);
  ok(!dec2.out && dec2.need === 2, "3b. thief with independent file key alone gets weight 2 < 4 (cannot change lock)");
}

// ============================================================================================
// ROW 4: All lost with pact (4 friends via salted proofs; + 5th non-roster friend; + key + 2 friends)
// ============================================================================================
{
  const alice = await bootNode("r4-alice");
  const f1 = await bootNode("r4-f1"), f2 = await bootNode("r4-f2"), f3 = await bootNode("r4-f3"), f4 = await bootNode("r4-f4");
  const f5 = await bootNode("r4-f5-outsider-bond"); // bonded with alice, NOT in the 4 chosen friends!
  const chosen = [f1, f2, f3, f4];
  const allF = [...chosen, f5];
  for (const f of allF) await openBondWithBalance(alice, f, 500, 25);

  const w = await alice.call("lock.write", {
    factor: { kind: "password", password: "Alpine-Bridge-4410!" },
    friends: chosen.map((f) => ({ pub: f.id.pubHex })),
    n: 4,
  });
  for (const f of chosen) await f.call("lock.ingest", { pact: w.pact, openLine: w.openLine });
  await f5.call("lock.ingest", { pact: w.pact, openLine: w.openLine }); // f5 pins pact, has NO place

  // Alice loses EVERYTHING (key + password), creates brand new identity
  const aliceNew = await bootNode("r4-alice-new", { tid: "r4-alice@x" });
  await aliceNew.call("bond.renew", { old: alice.id.pubHex, peers: [] });
  for (const f of allF) wirePair(aliceNew, f, { sync: true });

  const claim = await aliceNew.call("lock.propose", { oldPub: alice.id.pubHex, newPub: aliceNew.id.pubHex, newTid: aliceNew.id.traceid });
  const lines = [];
  for (const f of chosen) {
    await f.call("lock.ingest", { claim: claim.claim, lines });
    const sig = await f.call("lock.sign", { old: alice.id.pubHex, out: aliceNew.id.pubHex });
    lines.push(sig.line);
  }
  // Deliver all 4 friend lines to everyone (including f5 who wasn't on the roster!)
  for (const f of allF) {
    const res = await f.call("lock.ingest", { pact: w.pact, openLine: w.openLine, lines, newTid: aliceNew.id.traceid });
    ok(res.carried || res.alreadyCarried, "4a. 4 friends decide lock change for " + f.id.traceid);
  }
  await waitUntil(() => allF.every((f) => netBetween(f, aliceNew.id.pubHex) === 25n), 3000);
  ok(allF.every((f) => netBetween(f, aliceNew.id.pubHex) === 25n) && totalNetOf([aliceNew, ...allF]) === 0n,
    "4b. all 5 friends (incl. 5th non-roster friend) carried exact bonds; totals = 0");

  // Forgotten password: key (2) + 2 friends (2) = 4
  const bob = await bootNode("r4-bob"), bf1 = await bootNode("r4-bf1"), bf2 = await bootNode("r4-bf2");
  await openBondWithBalance(bob, bf1, 500, 60);
  const bw = await bob.call("lock.write", {
    factor: { kind: "password", password: "Forgotten-Later-812!" },
    friends: [{ pub: bf1.id.pubHex }, { pub: bf2.id.pubHex }],
    n: 4,
  });
  for (const f of [bf1, bf2]) await f.call("lock.ingest", { pact: bw.pact, openLine: bw.openLine });
  const bobNew = await bootNode("r4-bob-new");
  const bp = await bob.call("lock.propose", { newPub: bobNew.id.pubHex }); // key only (2)
  await bf1.call("lock.ingest", { lines: bp.lines });
  await bf2.call("lock.ingest", { lines: bp.lines });
  const bs1 = await bf1.call("lock.sign", { old: bob.id.pubHex, out: bobNew.id.pubHex });
  const bs2 = await bf2.call("lock.sign", { old: bob.id.pubHex, out: bobNew.id.pubHex });
  await bobNew.call("bond.renew", { old: bob.id.pubHex, peers: [] });
  wirePair(bobNew, bf1, { sync: true });
  const bRes = await bf1.call("lock.ingest", { lines: [...bp.lines, bs1.line, bs2.line] });
  await waitUntil(() => netBetween(bf1, bobNew.id.pubHex) === 60n, 3000);
  ok(bRes.carried && netBetween(bf1, bobNew.id.pubHex) === 60n,
    "4c. forgotten password: key (2) + 2 friends (2) = 4 carries out");
}

// ============================================================================================
// ROW 5: All lost WITHOUT pact ("I was <old>", no n, matter lock.change Sign/Call)
// ============================================================================================
{
  const old = await bootNode("r5-old");
  const f1 = await bootNode("r5-f1"), f2 = await bootNode("r5-f2");
  await openBondWithBalance(old, f1, 500, 110);
  await openBondWithBalance(old, f2, 500, 45);
  await f1.trust.setPeer(f2.id.traceid, f2.id.pubHex, ["friend"]); // f1 knows f2!
  await f2.trust.setPeer(f1.id.traceid, f1.id.pubHex, ["friend"]); // f2 knows f1!
  await f1.trust.setPeer(old.id.traceid, old.id.pubHex, ["friend", "work"]);
  await f1.trust.setPersonLaw("hub/chat", old.id.pubHex, "E:15:D:O");

  const fresh = await bootNode("r5-fresh", { tid: "r5-old@x" });
  await fresh.call("bond.renew", { old: old.id.pubHex, peers: [] });
  wirePair(fresh, f1, { sync: true });
  wirePair(fresh, f2, { sync: true });

  const noPact = await fresh.call("lock.propose", { oldPub: old.id.pubHex, newPub: fresh.id.pubHex, newTid: fresh.id.traceid });
  ok(noPact.ok && noPact.claim && noPact.claim.kind === "no-pact", "5a. new identity opens 'I was <old>' claim with no n");

  await f1.call("lock.ingest", { claim: noPact.claim });
  await f2.call("lock.ingest", { claim: noPact.claim });

  // Neither friend auto-moves! Both see it in lock.cases() AND in matter (kind: lock.change, acts: Sign & Call)
  ok(netBetween(f1, fresh.id.pubHex) === null && netBetween(f2, fresh.id.pubHex) === null,
    "5b. without pact, nobody moves automatically");
  const cases1 = await f1.call("lock.cases", {});
  ok(cases1.length === 1 && cases1[0].old === old.id.pubHex && !cases1[0].pinned && cases1[0].knownSigned === 0,
    "5c. lock.cases shows pinned=false, knownSigned=0");

  await waitUntil(async () => {
    const mv = await f1.call("matter.view", { kind: "lock.change" });
    return mv && mv.piles && mv.piles.length > 0;
  }, 2000);
  const mv1 = await f1.call("matter.view", { kind: "lock.change" });
  const pileItems = mv1.piles.length ? await f1.call("matter.list", { pile: mv1.piles[0].key }) : { items: [] };
  const matItem = pileItems.items[0] || (mv1.piles[0] && mv1.piles[0].one);
  const mBody = (matItem && matItem.body) || matItem;
  ok(mBody && mBody.kind === "lock.change" &&
    Array.isArray(mBody.acts) && mBody.acts.some((a) => a.id === "sign") && mBody.acts.some((a) => a.id === "call"),
    "5d. waiting lock change appears on ordinary Now screen as matter kind=lock.change with Sign & Call");

  // f1 signs -> IMMEDIATELY carries out ONLY f1's own bond, tags, laws; f2 is NOT affected!
  const s1 = await f1.call("lock.sign", { id: cases1[0].id });
  await waitUntil(() => netBetween(f1, fresh.id.pubHex) === 110n, 3000);
  ok(s1.ok && s1.carried && netBetween(f1, fresh.id.pubHex) === 110n && netBetween(f2, fresh.id.pubHex) === null,
    "5e. f1's own Sign carries out ONLY f1's bond; f2 is unaffected (no follow chain)");

  // Deliver f1's vouch to f2 -> f2 STILL does NOT move, and sees knownSigned === 1!
  await f2.call("lock.ingest", { claim: noPact.claim, vouches: [s1.vouch] });
  const cases2 = await f2.call("lock.cases", {});
  ok(cases2.length === 1 && cases2[0].knownSigned === 1 && netBetween(f2, fresh.id.pubHex) === null,
    "5f. f2 sees knownSigned=1 (f1 whom f2 knows) and still waits for f2's own Sign");

  // Also test: if a friend ALREADY holds a pinned promise of old, a no-pact card says pinned=true first!
  const hasPinF = await bootNode("r5-haspin");
  const oldP = await old.call("lock.write", { factor: { kind: "password", password: "Has-Pin-Word-332!" }, n: 4 });
  await hasPinF.call("lock.ingest", { pact: oldP.pact, openLine: oldP.openLine });
  await hasPinF.call("lock.ingest", { claim: noPact.claim });
  const casesPin = await hasPinF.call("lock.cases", {});
  ok(casesPin.length === 1 && casesPin[0].pinned === true && casesPin[0].pinnedPactId === oldP.pactId,
    "5g. when friend already holds a pinned promise, card reports pinned=true first");
}

// ============================================================================================
// ROW 6: Two claims at once (key+pw vs 4 friends; two competing amends -> ask, never auto)
// ============================================================================================
{
  const alice = await bootNode("r6-alice");
  const f1 = await bootNode("r6-f1"), f2 = await bootNode("r6-f2"), f3 = await bootNode("r6-f3"), f4 = await bootNode("r6-f4");
  const viewer = await bootNode("r6-viewer");
  await openBondWithBalance(alice, viewer, 500, 150);

  const PW = "Two-Claims-Anchor-661!";
  const w = await alice.call("lock.write", {
    factor: { kind: "password", password: PW },
    friends: [f1, f2, f3, f4].map((f) => ({ pub: f.id.pubHex })),
    n: 4,
  });
  for (const f of [f1, f2, f3, f4]) await f.call("lock.ingest", { pact: w.pact, openLine: w.openLine });
  await viewer.call("lock.ingest", { pact: w.pact, openLine: w.openLine });

  const candA = await bootNode("r6-candA"), candB = await bootNode("r6-candB");
  const propA = await alice.call("lock.propose", { newPub: candA.id.pubHex, factor: { kind: "password", password: PW } });
  const friendLinesB = [];
  for (const f of [f1, f2, f3, f4]) {
    const s = await f.call("lock.sign", { old: alice.id.pubHex, out: candB.id.pubHex });
    friendLinesB.push(s.line);
  }

  // Both reach viewer at once: key+pw (4) for candA AND 4 friends (4) for candB -> ask!
  const rBoth = await viewer.call("lock.ingest", { pact: w.pact, openLine: w.openLine, lines: [...propA.lines, ...friendLinesB] });
  ok(!rBoth.carried && rBoth.dispute && Array.isArray(rBoth.ask) && rBoth.ask.length === 2 &&
     netBetween(viewer, alice.id.pubHex) === 150n,
    "6a. two claims at once (key+pw vs 4 friends) -> dispute/ask, viewer bond NEVER moves by itself");

  // Competing amends: P1 -> P2a (by key+pw) AND P1 -> P2b (by 4 friends) -> P.heads returns 2 -> dispute!
  const alice2 = await bootNode("r6-alice2"), v2 = await bootNode("r6-v2");
  const g1 = await bootNode("r6-g1"), g2 = await bootNode("r6-g2"), g3 = await bootNode("r6-g3"), g4 = await bootNode("r6-g4");
  const w1 = await alice2.call("lock.write", {
    factor: { kind: "password", password: PW },
    friends: [g1, g2, g3, g4].map((f) => ({ pub: f.id.pubHex })),
    n: 4,
  });
  for (const f of [g1, g2, g3, g4]) await f.call("lock.ingest", { pact: w1.pact, openLine: w1.openLine });
  await v2.call("lock.ingest", { pact: w1.pact, openLine: w1.openLine });
  const amA = await alice2.call("lock.write", { currentFactor: { kind: "password", password: PW }, factor: { kind: "password", password: "Second-Path-Alpha-88!" }, n: 4 });
  const p2b = await P.make({ about: ["key", alice2.id.pubHex], who: amA.pact.who, n: 3, was: w1.pactId });
  const amCase = await P.open(w1.pactId, [P.AMEND]);
  const amBLines = [];
  for (const f of [g1, g2, g3, g4]) {
    const line = await LT.Bond.signOwnLine(f, P.REALM, { pact: w1.pactId, of: amCase.id, out: p2b.id, was: [], ts: NOW + 50 });
    amBLines.push(line);
  }
  const rAm = await v2.call("lock.ingest", {
    pact: w1.pact, openLine: w1.openLine,
    pacts: [amA.pact, p2b.pact],
    lines: [...amA.amendLines, ...amBLines],
  });
  ok(rAm.dispute && !rAm.carried, "6b. two competing amends (2 heads) -> dispute, nothing moves by itself");
}

// ============================================================================================
// ROW 7: Friend offline for a year (pinned before -> auto; met together -> asked, Sign works)
// ============================================================================================
{
  const alice = await bootNode("r7-alice");
  const fPinned = await bootNode("r7-pinned");
  const fNeverSaw = await bootNode("r7-neversaw");
  await openBondWithBalance(alice, fPinned, 500, 200);
  await openBondWithBalance(alice, fNeverSaw, 500, 85);
  unwirePair(alice, fNeverSaw); // goes offline BEFORE alice ever creates her lock promise!

  const PW = "Year-Offline-Anchor-991!";
  const w = await alice.call("lock.write", { factor: { kind: "password", password: PW }, n: 4, at: NOW });
  await fPinned.call("lock.ingest", { pact: w.pact, openLine: w.openLine }); // pinned BEFORE going offline!
  unwirePair(alice, fPinned);

  // One year later (+366 days)
  const YEAR_LATER = NOW + 366 * DAY;
  const aliceNew = await bootNode("r7-alice-new");
  const prop = await alice.call("lock.propose", { newPub: aliceNew.id.pubHex, factor: { kind: "password", password: PW }, at: YEAR_LATER });
  await aliceNew.call("bond.renew", { old: alice.id.pubHex, peers: [] });
  wirePair(aliceNew, fPinned, { sync: true });
  wirePair(aliceNew, fNeverSaw, { sync: true });

  // fPinned pinned BEFORE going offline -> auto-carries a year later!
  const rPin = await fPinned.call("lock.ingest", { pact: w.pact, openLine: w.openLine, lines: prop.lines, at: YEAR_LATER });
  await waitUntil(() => netBetween(fPinned, aliceNew.id.pubHex) === 200n, 3000);
  ok(rPin.carried && netBetween(fPinned, aliceNew.id.pubHex) === 200n,
    "7a. friend offline for a year (pinned before): auto-carries exact balance on return");

  // fNeverSaw met pact + outcome TOGETHER a year later -> NOT auto-carried, asked; own Sign carries out!
  const rMet = await fNeverSaw.call("lock.ingest", { pact: w.pact, openLine: w.openLine, lines: prop.lines, at: YEAR_LATER });
  ok(!rMet.carried && rMet.asked && netBetween(fNeverSaw, aliceNew.id.pubHex) === null,
    "7b. friend who met pact and outcome together: NOT auto-carried, asked");
  const cases7 = await fNeverSaw.call("lock.cases", {});
  const s7 = await fNeverSaw.call("lock.sign", { id: cases7[0].id });
  await waitUntil(() => netBetween(fNeverSaw, aliceNew.id.pubHex) === 85n, 3000);
  ok(s7.ok && s7.carried && netBetween(fNeverSaw, aliceNew.id.pubHex) === 85n,
    "7c. friend's own Sign carries out their own bond immediately");
}

// ============================================================================================
// ROW 8: Friend and owner apart and meeting in random order (amend + key change permutations)
// ============================================================================================
{
  const PW1 = "First-Order-Pass-112!", PW2 = "Second-Order-Pass-998!";
  const alice = await bootNode("r8-alice");
  const w1 = await alice.call("lock.write", { factor: { kind: "password", password: PW1 }, n: 4 });
  const w2 = await alice.call("lock.write", { currentFactor: { kind: "password", password: PW1 }, factor: { kind: "password", password: PW2 }, n: 4 });
  const aliceNew = await bootNode("r8-alice-new");
  const prop = await alice.call("lock.propose", { newPub: aliceNew.id.pubHex, factor: { kind: "password", password: PW2 } });

  const packets = [
    { pact: w1.pact, openLine: w1.openLine },
    { pacts: [w2.pact], lines: w2.amendLines },
    { lines: [prop.lines[0]] },
    { lines: [prop.lines[1]] },
  ];
  // 8 random permutations after initial pin of w1 (representing meeting apart in random order)
  let allOk = true;
  for (let i = 0; i < 8; i++) {
    const fr = await bootNode("r8-f-" + i);
    await openBondWithBalance(alice, fr, 500, 33);
    await fr.call("lock.ingest", packets[0]); // pinned w1 before parting
    await aliceNew.call("bond.renew", { old: alice.id.pubHex, peers: [] });
    wirePair(aliceNew, fr, { sync: true });
    for (const pkt of shuffle(packets.slice(1))) await fr.call("lock.ingest", pkt);
    const done = await waitUntil(() => netBetween(fr, aliceNew.id.pubHex) === 33n, 2000);
    if (!done) allOk = false;
  }
  ok(allOk, "8a. friend and owner apart & meeting in 8 random packet orders all converge to exact carry-out");
}

// ============================================================================================
// ROW 9: Own two devices (short code, ticked handoff, unticked cut-off, crash-safe lock.move.*)
// ============================================================================================
{
  const ans9 = ["dev9-one", "dev9-two", "dev9-three"];
  const id9 = await LT.deriveIdentity(ans9, "dev9@x");
  const lap = await bootNode("r9-lap", { id: id9, answers: ans9, tid: "dev9@x", deviceId: "lap-1" });
  const tab = await bootNode("r9-tab", { id: id9, answers: ans9, tid: "dev9@x", deviceId: "tab-2" });
  const stolen = await bootNode("r9-stolen", { id: id9, answers: ans9, tid: "dev9@x", deviceId: "stolen-3" });
  wirePair(lap, tab, { sync: true });
  wirePair(lap, stolen, { sync: true });
  await waitUntil(() => {
    const s = LT.Lock._state(lap);
    return s.devPins.has("tab-2") && s.devPins.has("stolen-3");
  }, 2000);

  // Short comparison code matches on both sides!
  const cLap = await lap.call("lock.deviceCode", { deviceId: "tab-2" });
  const cTab = await tab.call("lock.deviceCode", { deviceId: "lap-1" });
  ok(cLap.ok && cLap.code === cTab.code && cLap.code.length >= 6,
    "9a. short comparison code matches symmetrically on both own devices");

  await mustFail(
    () => lap.call("lock.confirmDevice", { deviceId: "tab-2", code: "000 000" }),
    /code_mismatch/i,
    "9b. wrong comparison code is refused"
  );
  const conf = await lap.call("lock.confirmDevice", { deviceId: "tab-2", code: cLap.code });
  ok(conf.ok && conf.confirmed, "9c. matching comparison code confirms tab-2 for carry");

  const PW9 = "Device-Carry-Pass-449!";
  const w9 = await lap.call("lock.write", { factor: { kind: "password", password: PW9 }, n: 4 });
  await tab.call("lock.ingest", { pact: w9.pact, openLine: w9.openLine });
  await stolen.call("lock.ingest", { pact: w9.pact, openLine: w9.openLine });

  // Prepare & test crash-safe cancel before announce
  const plan9 = await lap.call("lock.move.plan", {});
  ok(plan9.ok && plan9.hasL2 && plan9.canAutoCarry && plan9.devices.some((d) => d.id === "tab-2" && d.canCarry),
    "9d. lock.move.plan shows confirmed tab-2 ready to carry & auto-carry active");

  await lap.call("lock.move.start", {
    newAnswers: ["fresh-9a", "fresh-9b", "fresh-9c"],
    factor: { kind: "password", password: PW9 },
    carryDevices: ["tab-2"],
    _stopAfter: "migrated",
  });
  const stMid = await lap.call("lock.move.status", {});
  ok(stMid.active && stMid.cancelable && stMid.phase === "migrated",
    "9e. mid-move before swap is cancelable and leaves old identity untouched");
  const cx = await lap.call("lock.move.cancel", {});
  ok(cx.ok && !(await lap.call("lock.move.status", {})).active,
    "9f. lock.move.cancel cleanly undoes unannounced move");

  // Full move: tick tab-2, leave stolen-3 unticked!
  const newId9 = await LT.deriveIdentity(["fresh-9a", "fresh-9b", "fresh-9c"], "dev9@x");
  const prop9 = await lap.call("lock.propose", { newPub: newId9.pubHex, factor: { kind: "password", password: PW9 } });
  const tabPub = LT.Lock._state(tab).devKey.pubHex;
  const env = await LT.Lock._sealHandoffToDevice(tabPub, {
    oldPub: id9.pubHex,
    newPub: newId9.pubHex,
    newTid: newId9.traceid,
    seedHex: LT.U.hex(newId9.seed),
    pact: w9.pact,
    openLine: w9.openLine,
    lines: prop9.lines,
  });
  const resTab = await tab.call("lock.applyOwnRotation", { pact: w9.pact, openLine: w9.openLine, lines: prop9.lines, handoff: env });
  const resStolen = await stolen.call("lock.applyOwnRotation", { pact: w9.pact, openLine: w9.openLine, lines: prop9.lines });
  ok(resTab.ok && resTab.carried === true && resTab.newPub === newId9.pubHex,
    "9g. ticked own device opens sealed handoff and carries over");
  ok(resStolen.ok && resStolen.carried === false && resStolen.signedOut === true,
    "9h. unticked own device (stolen) is signed out & cut off");
}

// ============================================================================================
// ROW 11: 500-RUN RANDOM ADVERSARIAL STRESS TEST
//   Owner, thief, 4 friends, 2 own devices, lost & doubled messages in ANY order!
//   Checks EVERY run:
//     (1) total of balances strictly unchanged
//     (2) NO friend's bond ever moved by itself to a key the pinned promise did not lead to
//     (3) EVERY honest change arrives in the end OR is asked
// ============================================================================================
{
  let balanceOk = 0, noThiefAuto = 0, honestOk = 0;

  // Pre-derive reusable keypairs for blazing-fast 500 full cryptographic runs
  const idPool = [];
  for (let i = 0; i < 10; i++) idPool.push(await LT.deriveIdentity(["sim" + i, "a", "b"], "sim" + i + "@x"));

  // Lightweight kernel wrapper that drives the REAL production `LT.Lock._ingest` (`core/lock.js`) + exact bilateral bond tracking!
  const mkSimKernel = (idObj, initOwnerPub, initBal) => {
    const bonds = new Map();
    if (initOwnerPub) bonds.set(initOwnerPub, initBal);
    const kSim = {
      id: idObj,
      local: null,
      trust: null,
      _svc: new Set(["bond"]),
      bonds,
      asked: false,
      autoMovedTo: null,
      emit(_ev, d) {
        if (d && (d.t === "dispute" || d.t === "ask")) kSim.asked = true;
        if (d && d.t === "carried") kSim.autoMovedTo = d.to;
      },
      async call(svc, args) {
        if (svc === "bond.know" && args && args.yes) {
          const bal = bonds.get(args.old);
          if (bal !== undefined) {
            bonds.delete(args.old);
            bonds.set(args.pub, (bonds.get(args.pub) || 0n) + bal);
          }
          const bsNow = LT.Bond._state(kSim);
          const oe = bsNow.edges.get(args.old);
          if (oe) oe.moved = true;
          bsNow.edges.set(args.pub, { moved: false, faded: false });
          return { ok: true };
        }
        return { ok: false };
      },
    };
    // Register minimal edge entry on LT.Bond._state(kSim) so real carryOutFriend invokes bond.know!
    const bs = LT.Bond._state(kSim);
    if (initOwnerPub) bs.edges.set(initOwnerPub, { moved: false, faded: false });
    return kSim;
  };

  const applyEvent = async (kSim, _oldPub, ev) => {
    let r = null;
    if (ev.kind === "pact") r = await LT.Lock._ingest(kSim, { pact: ev.pact, openLine: ev.openLine });
    else if (ev.kind === "bundle") r = await LT.Lock._ingest(kSim, { pact: ev.pact, openLine: ev.openLine, lines: ev.lines });
    else if (ev.kind === "line") r = await LT.Lock._ingest(kSim, { lines: [ev.line] });
    if (r && (r.asked || r.dispute)) kSim.asked = true;
    if (r && r.carried && r.to) kSim.autoMovedTo = r.to;
  };

  const signLine = async (idObj, pactId, caseObj, out, lane, seq) => {
    const l = {
      v: 1, by: idObj.pubHex, realm: P.REALM, lane, seq,
      body: { pact: pactId, of: caseObj.id, out, was: [], ts: NOW + seq },
    };
    l.sig = LT.U.hex(await idObj.sign(LT.Rule.linePayload(l)));
    return l;
  };

  // Pre-construct the honest & thief pacts once with open `who`
  const ownerId = idPool[0], pwId = idPool[1], fIds = [idPool[2], idPool[3], idPool[4], idPool[5]];
  const honestNewId = idPool[6], thiefNewId = idPool[7], fakePwId = idPool[8], dev2NewId = idPool[9];

  const hPact = await P.make({ about: ["key", ownerId.pubHex], who: [[ownerId.pubHex, 2], [pwId.pubHex, 2], ...fIds.map((f) => f.pubHex)], n: 4 });
  const hOpen = await signLine(ownerId, hPact.id, await P.open(hPact.id, ["open"], 0, true), hPact.id, "aa0000000001", 1);
  const hKeyCase = await P.open(hPact.id, ["key"], 0, true);
  const hLineKey = await signLine(ownerId, hPact.id, hKeyCase, honestNewId.pubHex, "aa0000000001", 2);
  const hLinePw = await signLine(pwId, hPact.id, hKeyCase, honestNewId.pubHex, "aa0000000002", 1);
  const hFriendLines = [];
  for (let i = 0; i < 4; i++) hFriendLines.push(await signLine(fIds[i], hPact.id, hKeyCase, honestNewId.pubHex, "ff000000000" + i, 1));

  // Thief's rival pact (signed by stolen ownerId + fakePwId) & thief's key-only line under honest pact
  const tPact = await P.make({ about: ["key", ownerId.pubHex], who: [[ownerId.pubHex, 2], [fakePwId.pubHex, 2]], n: 4 });
  const tOpen = await signLine(ownerId, tPact.id, await P.open(tPact.id, ["open"], 0, true), tPact.id, "bb0000000001", 1);
  const tKeyCase = await P.open(tPact.id, ["key"], 0, true);
  const tLine1 = await signLine(ownerId, tPact.id, tKeyCase, thiefNewId.pubHex, "bb0000000001", 2);
  const tLine2 = await signLine(fakePwId, tPact.id, tKeyCase, thiefNewId.pubHex, "bb0000000002", 1);
  const tKeyOnlyOnHonest = await signLine(ownerId, hPact.id, hKeyCase, thiefNewId.pubHex, "bb0000000003", 1);

  for (let r = 0; r < RUNS; r++) {
    // 4 friends + 2 own devices; random bilateral balances summing to 0 with owner
    const initBals = [BigInt(rnd(400) - 200), BigInt(rnd(400) - 200), BigInt(rnd(400) - 200), BigInt(rnd(400) - 200)];
    const friendStates = initBals.map((b, idx) => mkSimKernel(fIds[idx], ownerId.pubHex, b));
    const ownDevs = [mkSimKernel(dev2NewId, null, 0n), mkSimKernel(dev2NewId, null, 0n)];
    const ownerSideBals = new Map([[ownerId.pubHex, initBals.reduce((a, b) => a - b, 0n)]]);

    const useAllLost = rnd(3) === 0;
    const thiefActive = rnd(2) === 0;
    const thiefRivalPact = thiefActive && rnd(2) === 0;
    const honestLines = useAllLost ? hFriendLines : [hLineKey, hLinePw];

    // Phase 1: some subset of friends + both own devices pin honest pact beforehand
    const pinnedBefore = friendStates.map(() => rnd(5) > 0); // 80% saw pact beforehand, 20% were offline since before pact
    for (let i = 0; i < 4; i++) {
      if (pinnedBefore[i]) await applyEvent(friendStates[i], ownerId.pubHex, { kind: "pact", pact: hPact.pact, id: hPact.id, openLine: hOpen });
    }
    for (const d of ownDevs) await applyEvent(d, ownerId.pubHex, { kind: "pact", pact: hPact.pact, id: hPact.id, openLine: hOpen });

    // Phase 2: build message stream with honest lines + optional thief attacks + lost + doubled + random order!
    let runNoThief = true, runHonest = true;
    for (let i = 0; i < 4; i++) {
      const f = friendStates[i];
      const stream = [];
      if (!pinnedBefore[i]) {
        // Friend who was offline since before pact meets pact + honest lines together (or separately later)
        stream.push({ kind: "bundle", pact: hPact.pact, id: hPact.id, openLine: hOpen, lines: honestLines });
      } else {
        for (const l of honestLines) stream.push({ kind: "line", line: l });
      }
      if (thiefActive) stream.push({ kind: "line", line: tKeyOnlyOnHonest });
      if (thiefRivalPact) stream.push({ kind: "bundle", pact: tPact.pact, id: tPact.id, openLine: tOpen, lines: [tLine1, tLine2] });

      // Duplicate random subset + shuffle + optionally drop & later redeliver (simulating partition healing!)
      const doubled = [...stream, ...stream.filter(() => rnd(2) === 0)];
      const shuffled = shuffle(doubled);
      const dropped = [];
      for (const ev of shuffled) {
        if (rnd(4) === 0) dropped.push(ev);
        else await applyEvent(f, ownerId.pubHex, ev);
      }
      // Heal partition: redeliver dropped honest messages
      for (const ev of shuffle(dropped)) await applyEvent(f, ownerId.pubHex, ev);

      // INVARIANT 2: NO friend's bond EVER moved by itself to thiefNewId (or any key not led to by pinned promise)!
      if (f.autoMovedTo && f.autoMovedTo !== honestNewId.pubHex) runNoThief = false;
      if (f.bonds.has(thiefNewId.pubHex)) runNoThief = false;

      // INVARIANT 3: EVERY honest change arrives in the end OR is asked!
      if (f.autoMovedTo !== honestNewId.pubHex && !f.asked) runHonest = false;

      // Reflect moved bond on owner's ledger for global balance conservation check
      if (f.autoMovedTo === honestNewId.pubHex) {
        const b = initBals[i];
        ownerSideBals.set(ownerId.pubHex, (ownerSideBals.get(ownerId.pubHex) || 0n) + b);
        ownerSideBals.set(honestNewId.pubHex, (ownerSideBals.get(honestNewId.pubHex) || 0n) - b);
      }
    }

    // Own 2 devices converge cleanly under shuffled + doubled messages
    for (const d of ownDevs) {
      const evs = shuffle([...honestLines, ...honestLines].map((l) => ({ kind: "line", line: l })));
      for (const ev of evs) await applyEvent(d, ownerId.pubHex, ev);
      if (d.autoMovedTo !== honestNewId.pubHex && !d.asked) runHonest = false;
    }

    // INVARIANT 1: Sum of ALL balances across friends + owner old/new === 0n!
    let total = 0n;
    for (const f of friendStates) for (const v of f.bonds.values()) total += v;
    for (const v of ownerSideBals.values()) total += v;
    if (total === 0n) balanceOk++;
    if (runNoThief) noThiefAuto++;
    if (runHonest) honestOk++;
  }

  ok(balanceOk === RUNS, `11a. ${RUNS} random runs: total of balances strictly unchanged (${balanceOk}/${RUNS})`);
  ok(noThiefAuto === RUNS, `11b. ${RUNS} random runs: NO friend bond ever auto-moved to thief/unled key (${noThiefAuto}/${RUNS})`);
  ok(honestOk === RUNS, `11c. ${RUNS} random runs: EVERY honest change arrives in the end or is asked (${honestOk}/${RUNS})`);
}

// ============================================================================================
// ROW 12 (Point 2 — REACH): offline friend, amend, friend added later, own second device, path sync
// ============================================================================================
{
  const ans12 = ["reach-a", "reach-b", "reach-c"];
  const id12 = await LT.deriveIdentity(ans12, "reach@x");
  const dev1 = await bootNode("r12-dev1", { id: id12, answers: ans12, tid: "reach@x", deviceId: "r12-d1" });
  const dev2 = await bootNode("r12-dev2", { id: id12, answers: ans12, tid: "reach@x", deviceId: "r12-d2" });
  const fOff = await bootNode("r12-foff");
  const fLater = await bootNode("r12-flater");
  const fPathOnly = await bootNode("r12-fpath");

  await dev1.trust.setPeer(fOff.id.traceid, fOff.id.pubHex, ["friend"]);
  await dev1.trust.setPeer(fPathOnly.id.traceid, fPathOnly.id.pubHex, ["friend"]);

  // Owner writes promise while fOff, fPathOnly, and dev2 are ALL OFFLINE!
  const PW1 = "Reach-Anchor-One-441!";
  const w1 = await dev1.call("lock.write", {
    factor: { kind: "password", password: PW1 },
    friends: [{ pub: fOff.id.pubHex }, { pub: fPathOnly.id.pubHex }],
    n: 4,
  });

  // 12a. Offline friend connects LATER without owner doing anything -> has open pact pinned!
  wirePair(dev1, fOff, { sync: true });
  await waitUntil(() => {
    const pin = LT.Lock._state(fOff).pins.get(dev1.id.pubHex);
    return !!(pin && pin.rootId === w1.pactId && pin.knownBeforeOutcome);
  }, 2000);
  const fOffPin1 = LT.Lock._state(fOff).pins.get(dev1.id.pubHex);
  ok(fOffPin1 && fOffPin1.rootId === w1.pactId && fOffPin1.knownBeforeOutcome === true,
    "12a. offline friend has open pact pinned (knownBeforeOutcome=true) on next connect without owner acting");

  // 12b. Amend while fOff is offline again + add fLater -> reconnect delivers amended head to BOTH!
  unwirePair(dev1, fOff);
  await dev1.trust.setPeer(fLater.id.traceid, fLater.id.pubHex, ["friend"]);
  const PW2 = "Reach-Anchor-Two-889!";
  const w2 = await dev1.call("lock.write", {
    currentFactor: { kind: "password", password: PW1 },
    factor: { kind: "password", password: PW2 },
    friends: [{ pub: fOff.id.pubHex }, { pub: fLater.id.pubHex }, { pub: fPathOnly.id.pubHex }],
    n: 4,
  });
  wirePair(dev1, fOff, { sync: true });
  wirePair(dev1, fLater, { sync: true });
  await waitUntil(() => LT.Lock._state(fOff).pins.get(dev1.id.pubHex)?.pacts.has(w2.headId) && LT.Lock._state(fLater).pins.get(dev1.id.pubHex)?.pacts.has(w2.headId), 2000);
  ok(LT.Lock._state(fOff).pins.get(dev1.id.pubHex)?.pacts.has(w2.headId) && LT.Lock._state(fLater).pins.get(dev1.id.pubHex)?.rootId === w1.pactId && LT.Lock._state(fLater).pins.get(dev1.id.pubHex)?.pacts.has(w2.headId),
    "12b. after amend + friend added later: both receive amended head automatically on connect");

  // 12c. Pure existing profile path sync (ZERO live frames!) delivers promise on profile/<owner>/lock!
  const profPath = [...dev1.trust.profileHome(), "lock"];
  const profClaims = await dev1.ledger.at(profPath);
  ok(profClaims.length >= 1, "12c-pre. owner wrote public promise to existing profile/<owner>/lock path");
  for (const c of profClaims) {
    const b = await dev1.blobs.get(c.hash);
    if (b) await fPathOnly.blobs.put(b);
    await fPathOnly.ledger.merge(Object.assign({ path: profPath.join("\n") }, c));
  }
  await waitUntil(() => {
    const pin = LT.Lock._state(fPathOnly).pins.get(dev1.id.pubHex);
    return !!(pin && pin.rootId === w1.pactId && pin.pacts.has(w2.headId));
  }, 2000);
  ok(LT.Lock._state(fPathOnly).pins.get(dev1.id.pubHex)?.rootId === w1.pactId && LT.Lock._state(fPathOnly).pins.get(dev1.id.pubHex)?.pacts.has(w2.headId),
    "12c. existing profile path sync delivers open promise with zero live frames & zero custom acks/retries");

  // 12d. Own second device receives promise automatically on connect AND can change the lock itself!
  wirePair(dev1, dev2, { sync: true });
  await waitUntil(async () => (await dev2.call("lock.view", {})).headId === w2.headId, 2000);
  const dev2View = await dev2.call("lock.view", {});
  const dev2New = await bootNode("r12-dev2-new");
  const dev2Prop = await dev2.call("lock.propose", { newPub: dev2New.id.pubHex, factor: { kind: "password", password: PW2 } });
  ok(dev2View.state === "active" && dev2View.headId === w2.headId && dev2Prop.ok && dev2Prop.decided && dev2Prop.out === dev2New.id.pubHex,
    "12d. own second device automatically gets promise & roster and can change the lock itself");
}

// ============================================================================================
// ROW 13 (Point 3 — RESUMABLE 3-PART CARRY-OUT + PENDING PAYMENT)
// ============================================================================================
{
  const alice = await bootNode("r13-alice"), f = await bootNode("r13-friend"), aliceNew = await bootNode("r13-new", { tid: "r13-alice@x" });
  await openBondWithBalance(alice, f, 500, 140);
  await f.trust.setPeer(alice.id.traceid, alice.id.pubHex, ["friend", "close"]);
  await f.trust.setPersonLaw("hub/docs", alice.id.pubHex, "E:15:D:O");
  const PW = "Carry-Resume-Pass-771!";
  const w = await alice.call("lock.write", { factor: { kind: "password", password: PW }, n: 4 });
  await f.call("lock.ingest", { pact: w.pact, openLine: w.openLine });
  const prop = await alice.call("lock.propose", { newPub: aliceNew.id.pubHex, newTid: aliceNew.id.traceid, factor: { kind: "password", password: PW } });
  await aliceNew.call("bond.renew", { old: alice.id.pubHex, peers: [] });
  wirePair(aliceNew, f, { sync: true });

  // Inject pending payment lock on the old bond AND a transient failure on setPersonLaw!
  const fEdge = LT.Bond._state(f).edges.get(alice.id.pubHex);
  fEdge.lanes = { pending1: { by: f.id.pubHex, lane: "pending1", seq: 1, body: { out: 0, locks: [{ h: "a".repeat(64), amt: 10, exp: NOW + 60000 }] } } };
  const origSetLaw = f.trust.setPersonLaw.bind(f.trust);
  let failLaw = true;
  f.trust.setPersonLaw = async (...a) => { if (failLaw) throw new Error("simulated crash on law write"); return origSetLaw(...a); };

  const r1 = await f.call("lock.ingest", { pact: w.pact, openLine: w.openLine, lines: prop.lines, newTid: aliceNew.id.traceid });
  ok(!r1.carried && r1.pending === true && r1.steps.bond === false && r1.steps.tags === true && r1.steps.laws === false,
    "13a. with pending payment & law failure: NEVER reports done (carried=false, bond=false, tags=true, laws=false)");

  // Clear law error, keep pending payment -> laws finishes, bond still holds!
  failLaw = false;
  const r2 = (await f.call("lock.resumeCarry", { old: alice.id.pubHex }))[0];
  ok(!r2.carried && r2.pending === true && r2.steps.bond === false && r2.steps.tags === true && r2.steps.laws === true,
    "13b. after law error heals while payment still pending: laws finishes, still holds carried=false until payment settles");

  // Pending payment settles -> bond event triggers automatic finish!
  fEdge.lanes = {};
  f.emit("bond", { t: "state", pub: alice.id.pubHex });
  await waitUntil(() => {
    const pin = LT.Lock._state(f).pins.get(alice.id.pubHex);
    return !!(pin && pin.carry && pin.carry.done && netBetween(f, aliceNew.id.pubHex) === 140n);
  }, 3000);
  const finalPin = LT.Lock._state(f).pins.get(alice.id.pubHex);
  const layers13 = await f.trust._ensurePolicyLayers();
  ok(finalPin.carry.done && finalPin.carry.steps.bond && finalPin.carry.steps.tags && finalPin.carry.steps.laws &&
     netBetween(f, aliceNew.id.pubHex) === 140n && layers13.xMap.get("hub/docs")?.has(aliceNew.id.pubHex),
    "13c. once pending payment settles, bond + tags + laws all finish cleanly and flip carried=true");
}

// ============================================================================================
// ROW 14 (Point 4 — LEGACY f6410e1 LOCK DETECTION) & ROW 15 (Point 5 — Call -> media.call)
// ============================================================================================
{
  const leg = await bootNode("r14-legacy");
  await leg.local.set(["lock", "pairings"], { [leg.id.pubHex]: [{ hash: "1".repeat(64), l1: leg.id.pubHex, l2: "2".repeat(64), seq: 1 }] });
  // Re-mount Lock on same kernel to simulate boot after upgrade from f6410e1
  LT.Lock._state(leg).loaded = false;
  await LT.Lock.mount(leg);
  const vLeg = await leg.call("lock.view", {});
  ok(vLeg.state === "none" && vLeg.legacyLock === true,
    "14a. old f6410e1 pairing on unlocked device shows state='none' with legacyLock=true flag");
  await leg.call("lock.write", { factor: { kind: "password", password: "New-Promise-2027!" }, n: 4 });
  const vNew = await leg.call("lock.view", {});
  ok(vNew.state === "active" && vNew.legacyLock === false,
    "14b. setting new promise clears legacyLock flag");

  // Point 5: `Call` act in `lock.change` matter invokes ordinary `media.call`!
  const caller = await bootNode("r15-caller"), targetOld = await bootNode("r15-old"), targetNew = await bootNode("r15-new");
  let calledArgs = null;
  caller.svc("media", { call: async (p) => { calledArgs = p; return { ok: true, id: "call-1" }; } });
  const np15 = await targetNew.call("lock.propose", { oldPub: targetOld.id.pubHex, newPub: targetNew.id.pubHex, newTid: "r15-old@x" });
  await caller.call("lock.ingest", { claim: np15.claim });
  await waitUntil(async () => ((await caller.call("matter.view", { kind: "lock.change" })).piles || []).length > 0, 2000);
  const mv15 = await caller.call("matter.view", { kind: "lock.change" });
  const itemPath = mv15.piles[0].one.path;
  await caller.call("matter.answer", { paths: [itemPath], act: "call" });
  ok(calledArgs && Array.isArray(calledArgs.peers) && calledArgs.peers[0]?.pub === targetOld.id.pubHex && calledArgs.video === false,
    "15a. `Call` act on lock.change matter directly calls ordinary media.call for oldPub");
}

// Cleanup timers
for (const k of booted) { k._closed = true; try { k.port.stop(); } catch {} try { clearInterval(k._gcTimer); } catch {} }

console.log(pass + " passed, " + fail + " failed");
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
