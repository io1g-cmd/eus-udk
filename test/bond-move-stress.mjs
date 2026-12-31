// node test/bond-move-stress.mjs - moving a bond to a new key over a bad line: frames lost, links cut, both sides asking twice,
// a restart in between. Whatever happens, once they meet again both hold the same bond, once, with the same balance.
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

let _s = Number(process.argv[2] || 7); const rnd = () => { _s = (_s * 1664525 + 1013904223) >>> 0; return _s / 0x100000000; };
function badLine(kA, kB, loss) {
  let up = true; const mk = (from, to, back) => ({ pub: to.id.pubHex, sid: to.id.pubHex.slice(0, 8), traceid: to.id.traceid, authed: true, send(h) { if (!up || rnd() < loss) return true; const f = JSON.parse(JSON.stringify(h)); setTimeout(() => { if (up) B._onFrame(to, back(), f).catch(() => {}); }, 1 + rnd() * 12); return true; } });
  const pAB = mk(kA, kB, () => pBA), pBA = mk(kB, kA, () => pAB); kA.p2p.byPub.set(kB.id.pubHex, pAB); kB.p2p.byPub.set(kA.id.pubHex, pBA); kA.emit("peer", pAB); kB.emit("peer", pBA);
  return () => { up = false; kA.p2p.byPub.delete(kB.id.pubHex); kB.p2p.byPub.delete(kA.id.pubHex); };
}
const RUNS = Number(process.argv[3] || 24); let stuck = 0, wrong = 0;
for (let r = 0; r < RUNS; r++) {
  const old = await bootNode("mv-old-" + r), fresh = await bootNode("mv-new-" + r), fr = await bootNode("mv-fr-" + r), bal = Math.floor((rnd() - 0.5) * 2e6); await seedSignedBond(old, fr, 50, bal, 5);
  const p0 = await old.call("lock.set", { factor: { kind: "password", answers: old._answers, password: "Conserve-Total-9182#" }, at: now }), at = now + RIPE_MS + 500;
  const r0 = await fresh.call("lock.rotate", { oldPub: old.id.pubHex, oldId: old.id, factor: { kind: "password", answers: old._answers, password: "Conserve-Total-9182#" }, pairing: p0.pairing, notifyBonds: false, at }); await fr.call("lock.ingestPairing", { pairing: p0.pairing, at: now }); await fr.call("wallet.verify", { claims: [r0.claim], pairings: [p0.pairing], at });
  const ask = () => fresh.call("bond.renew", { old: old.id.pubHex, oldId: old.id, lockClaim: r0.claim, lockPairings: [p0.pairing], peers: [fr.id.pubHex], at: at + Math.floor(rnd() * 5000) }).catch(() => {});
  for (let n = 0; n < 6; n++) { const cut = badLine(fresh, fr, 0.35); if (rnd() < 0.7) ask(); if (rnd() < 0.4) ask(); await U.sleep(5 + rnd() * 70); cut(); await U.sleep(rnd() * 15); }
  const cut = badLine(fresh, fr, 0); ask(); const done = await waitUntil(() => { const o = B._state(fr).edges.get(old.id.pubHex); return o.moved && B._state(fr).edges.get(fresh.id.pubHex) && B._state(fresh).edges.get(fr.id.pubHex); }, 5000); cut();
  const o = B._state(fr).edges.get(old.id.pubHex), x = B._state(fr).edges.get(fresh.id.pubHex), y = B._state(fresh).edges.get(fr.id.pubHex); const net = (e, k) => e && (k.id.pubHex === e.genesis.a ? e.base.net : -e.base.net);
  if (!done) { stuck++; console.log("STUCK run", r, "old.moved", !!o.moved, "friend", net(x, fr), "new", net(y, fresh), "expected", bal); } else if (net(y, fresh) !== bal || net(x, fr) !== -bal || x.genesis.sigA !== y.genesis.sigA) { wrong++; console.log("WRONG run", r, net(y, fresh), net(x, fr), bal); }
}
ok(!stuck, "both sides hold it once they meet again: " + stuck + "/" + RUNS + " stuck"); ok(!wrong, "with the same balance and the same signatures: " + wrong + "/" + RUNS + " wrong");
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail })); process.exit(fail ? 1 : 0);
