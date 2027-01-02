// node test/bond-move-stress.mjs [seeds...] — moving bonds to a new key over a bad line on core/lock.js + core/bond.js:
// lost, doubled, late messages, repeated disconnects, a friend restarted in the middle, and two friends moving at once.
// Runs 96 runs across 4 seeds (24/seed): none stuck, none one-sided, totals strictly unchanged.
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
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/cosign.js",
  "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/wallet.js",
  "core/matter.js", "core/round.js", "core/lock.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const U = LT.U;
const B = LT.Bond;
const LK = LT.Lock;

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok  ", n); } else { fail++; console.error("FAIL", n); } };

async function throwsMatching(fn, re, label) {
  try { await fn(); ok(false, label + " (did not throw)"); }
  catch (e) {
    const msg = String((e && (e.code || e.name)) || "") + " " + String((e && e.message) || e);
    ok(re.test(msg), label + (re.test(msg) ? "" : ` [got: ${msg}]`));
  }
}

const booted = [];
async function bootNode(name, opts = {}) {
  const ans = opts.answers || [name + " red", name + " blue", name + "Green#9"];
  const id = opts.id || await LT.deriveIdentity(ans, name + "@x");
  const k = await LT.Kernel.boot(id, opts.core);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  k._bondConfirmWord = async () => true;
  await k.call("bond.word", { sign: true }).catch(() => {});
  k._answers = ans;
  booted.push(k);
  return k;
}

/** Restart a kernel on the SAME underlying persisted stores (ledger, blobs, local) to prove crash/restart safety! */
async function restartNode(oldK) {
  oldK._closed = true;
  try { oldK.port.stop(); } catch {}
  try { clearInterval(oldK._gcTimer); } catch {}
  await U.sleep(25); // let any in-flight simulated frame timers on the killed instance drop
  const core = { ledger: oldK.ledger, blobs: oldK.blobs, local: oldK.local, db: oldK.db, trust: oldK.trust };
  const k = await LT.Kernel.boot(oldK.id, core);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  k._bondConfirmWord = async () => true;
  const bs = B._state(k);
  if (bs && bs.ready) await bs.ready;
  bs.ownWord = { ok: true, hash: "0".repeat(64) };
  booted.push(k);
  return k;
}

const DAY_MS = 86400000;
const RIPE_DAYS = B.RIPE;
const now = Date.now();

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

  for (const [selfK, otherK] of [[kA, kB], [kB, kA]]) {
    const bs = B._state(selfK);
    const rec = makeEdgeRec(selfK, otherK);
    bs.edges.set(otherK.id.pubHex, rec);
    bs.byEdgeId.set(edge, otherK.id.pubHex);
    bs.ownWord = { ok: true, hash: "0".repeat(64) };
    // Persist the edge into real ledger+blobs so a friend restart loads the exact signed bond!
    const bPath = ["key", selfK.id.traceid, selfK.id.pubHex, "bond", "edge", otherK.id.pubHex]; // where a bond is really kept, or a restart finds none
    const h = await selfK.blobs.putJSON(rec);
    await selfK.ledger.claim(selfK.id, bPath, h);
  }
  return { genesis, base };
}

function netOf(edge, k) {
  if (!edge || edge.moved || edge.faded) return null;
  return k.id.pubHex === edge.genesis.a ? edge.base.net : -edge.base.net;
}

const waitUntil = async (fn, ms = 5000, step = 15) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await U.sleep(step);
  }
  return !!(await fn());
};

// 0. Real slow RFC 7914 scrypt N=65536 r=8 derivation check + weak password refusal on new lock API
{
  const alice = await bootNode("stress-scrypt");
  const kp1 = await LK.deriveFactor({ kind: "password", password: "River-Lantern-9472!" }, alice.id.pubHex, { l1Seed: alice.id.seed, useRealScrypt: true });
  const kp2 = await LK.deriveFactor({ kind: "password", password: "River-Lantern-9472!" }, alice.id.pubHex, { l1Seed: alice.id.seed, useRealScrypt: true });
  const kpOther = await LK.deriveFactor({ kind: "password", password: "Different-Pass-9472!" }, alice.id.pubHex, { l1Seed: alice.id.seed, useRealScrypt: true });
  ok(kp1.pubHex.length === 64 && kp1.pubHex === kp2.pubHex && kp1.pubHex !== alice.id.pubHex && kp1.pubHex !== kpOther.pubHex,
    "L2 uses real slow scrypt over (seed + password) with distinct domain from L1");
  kp1.wipe(); kp2.wipe(); kpOther.wipe();

  LK._setTestScrypt({ N: 64, r: 4 });
  for (const badPw of ["short", "123456789012", "aaaaaaaaaaaa"]) {
    await throwsMatching(
      () => alice.call("lock.write", { factor: { kind: "password", password: badPw } }),
      /weak_password|weak|strength/i,
      `weak password refused: "${badPw}"`
    );
  }
}

// 1. 96 stress runs over 4 seeds (24 runs per seed):
//    lost, doubled, late messages, repeated disconnects, friend restarted mid-move, TWO friends moving at once!
const SEEDS = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [7, 19, 42, 99];
const RUNS_PER_SEED = 24;
const perSeedReport = [];

for (const seedVal of SEEDS) {
  let _s = seedVal >>> 0;
  const rnd = () => { _s = (_s * 1664525 + 1013904223) >>> 0; return _s / 0x100000000; };

  function badLine(kA, kB, loss, doubleRate) {
    let up = true;
    const dispatchFrame = (to, backFn, raw) => {
      if (!up || to._closed) return;
      const f = JSON.parse(JSON.stringify(raw));
      if (to.frames) to.frames.dispatch(backFn(), f);
      else B._onFrame(to, backFn(), f).catch(() => {});
    };
    const mk = (from, to, back) => ({
      pub: to.id.pubHex, sid: to.id.pubHex.slice(0, 8), traceid: to.id.traceid, authed: true,
      send(h) {
        if (!up || rnd() < loss) return true;
        setTimeout(() => dispatchFrame(to, back, h), 1 + rnd() * 14);
        if (rnd() < doubleRate) setTimeout(() => dispatchFrame(to, back, h), 4 + rnd() * 20);
        return true;
      },
    });
    const pAB = mk(kA, kB, () => pBA), pBA = mk(kB, kA, () => pAB);
    kA.p2p.byPub.set(kB.id.pubHex, pAB);
    kB.p2p.byPub.set(kA.id.pubHex, pBA);
    kA.emit("peer", pAB);
    kB.emit("peer", pBA);
    return () => { up = false; kA.p2p.byPub.delete(kB.id.pubHex); kB.p2p.byPub.delete(kA.id.pubHex); };
  }

  let stuck = 0, oneSided = 0, wrong = 0, restartedOk = 0;

  for (let r = 0; r < RUNS_PER_SEED; r++) {
    const tag = `s${seedVal}-r${r}`;
    const old = await bootNode(tag + "-old");
    const fresh = await bootNode(tag + "-new");
    let f1 = await bootNode(tag + "-f1");
    const f2 = await bootNode(tag + "-f2");
    const bal1 = Math.floor((rnd() - 0.5) * 2e6);
    const bal2 = Math.floor((rnd() - 0.5) * 2e6);
    await seedSignedBond(old, f1, 50, bal1, 5);
    await seedSignedBond(old, f2, 55, bal2, 5);

    const PW = "Conserve-Total-9182#";
    const w0 = await old.call("lock.write", { factor: { kind: "password", password: PW }, n: 4, at: now });
    // Both friends pin promise BEFORE the lock change
    await f1.call("lock.ingest", { pact: w0.pact, openLine: w0.openLine });
    await f2.call("lock.ingest", { pact: w0.pact, openLine: w0.openLine });

    const prop = await old.call("lock.propose", { newPub: fresh.id.pubHex, newTid: fresh.id.traceid, factor: { kind: "password", password: PW }, at: now + 1000 });
    await fresh.call("bond.renew", { old: old.id.pubHex, peers: [] });

    const deliverLines = (fr) => fr.call("lock.ingest", { pact: w0.pact, openLine: w0.openLine, lines: prop.lines, newTid: fresh.id.traceid }).catch(() => {});
    const ask = (fr) => fresh.call("bond.renew", { old: old.id.pubHex, peers: [fr.id.pubHex], at: now + 1000 + Math.floor(rnd() * 5000) }).catch(() => {});

    // Repeated disconnects, lost & doubled & late frames while TWO friends move at once, with f1 restarted mid-way!
    const restartAt = 2 + (r % 3);
    for (let step = 0; step < 6; step++) {
      const cut1 = badLine(fresh, f1, 0.35, 0.30);
      const cut2 = badLine(fresh, f2, 0.35, 0.30);
      if (rnd() < 0.75) deliverLines(f1);
      if (rnd() < 0.75) deliverLines(f2);
      if (rnd() < 0.5) ask(f1);
      if (rnd() < 0.5) ask(f2);
      await U.sleep(4 + rnd() * 35);
      cut1(); cut2();
      if (step === restartAt) {
        f1 = await restartNode(f1);
      }
      await U.sleep(rnd() * 10);
    }

    // Partition heals: clean reconnect for both friends (f1 is the restarted kernel!)
    const cut1 = badLine(fresh, f1, 0, 0);
    const cut2 = badLine(fresh, f2, 0, 0);
    await deliverLines(f1);
    await deliverLines(f2);
    ask(f1); ask(f2);

    const done = await waitUntil(() => {
      const o1 = B._state(f1).edges.get(old.id.pubHex), n1 = B._state(f1).edges.get(fresh.id.pubHex), fn1 = B._state(fresh).edges.get(f1.id.pubHex);
      const o2 = B._state(f2).edges.get(old.id.pubHex), n2 = B._state(f2).edges.get(fresh.id.pubHex), fn2 = B._state(fresh).edges.get(f2.id.pubHex);
      return !!(o1 && o1.moved && n1 && fn1 && o2 && o2.moved && n2 && fn2);
    }, 5000);
    cut1(); cut2();

    const o1 = B._state(f1).edges.get(old.id.pubHex), n1 = B._state(f1).edges.get(fresh.id.pubHex), fn1 = B._state(fresh).edges.get(f1.id.pubHex);
    const o2 = B._state(f2).edges.get(old.id.pubHex), n2 = B._state(f2).edges.get(fresh.id.pubHex), fn2 = B._state(fresh).edges.get(f2.id.pubHex);
    if (!done) {
      stuck++;
      if ((o1 && o1.moved) !== !!fn1 || (o2 && o2.moved) !== !!fn2) oneSided++;
      console.error("STUCK", tag, { o1m: !!(o1 && o1.moved), n1: !!n1, fn1: !!fn1, o2m: !!(o2 && o2.moved), n2: !!n2, fn2: !!fn2 });
    } else {
      restartedOk++;
      const ok1 = netOf(fn1, fresh) === bal1 && netOf(n1, f1) === -bal1 && n1.genesis.sigA === fn1.genesis.sigA && n1.genesis.sigB === fn1.genesis.sigB;
      const ok2 = netOf(fn2, fresh) === bal2 && netOf(n2, f2) === -bal2 && n2.genesis.sigA === fn2.genesis.sigA && n2.genesis.sigB === fn2.genesis.sigB;
      const tot = BigInt(netOf(fn1, fresh)) + BigInt(netOf(n1, f1)) + BigInt(netOf(fn2, fresh)) + BigInt(netOf(n2, f2));
      if (!ok1 || !ok2 || tot !== 0n) {
        wrong++;
        console.error("WRONG", tag, { bal1, bal2, tot: String(tot) });
      }
    }
  }
  perSeedReport.push({ seed: seedVal, runs: RUNS_PER_SEED, stuck, oneSided, wrong, restartedOk });
  ok(!stuck && !oneSided && !wrong, `seed ${seedVal} (${RUNS_PER_SEED} runs, 2 friends + mid-restart): stuck=${stuck}, oneSided=${oneSided}, wrong=${wrong}`);
}

for (const k of booted) { k._closed = true; try { k.port.stop(); } catch {} try { clearInterval(k._gcTimer); } catch {} }
console.log("SEED_REPORT:", JSON.stringify(perSeedReport));
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail, seeds: perSeedReport }));
process.exit(fail ? 1 : 0);
