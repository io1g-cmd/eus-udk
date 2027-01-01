// node test/trade-evidence.mjs — pact splits -> trade-channel (`bond`) evidence tests:
//   1. 4-person chain (Liar -- A -- B -- C): A has Liar blocked in every program, C offline at first;
//      Liar splits a pact line -> automatic once proof freezes Liar on A, travels along `bond` to B, then C on reconnect.
//   2. Person who never signed the shipped rule `word`: votes are void in pact, NOT frozen on trade channel.
//   3. Forged proof -> rejected everywhere.
//   4. Valid proof about a stranger nobody knows -> does NOT store, travel, or pile up.
//   5. Batch & 0x wallet line splits -> votes voided, never emit uncheckable core/rule.js proofs.
//   6. Honest cases: own 2 devices, restored backup, copied profile run twice -> zero splits, zero freeze.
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

for (const f of [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js", "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/cosign.js", "core/bond.js",
  "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const U = LT.U, R = LT.Rule, P = LT.Pact, O = LT.Outer;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("ok", n)) : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bootNode(name, fixedId) {
  const id = fixedId || await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  k._bondConfirmWord = async () => true;
  return k;
}

async function carryPrefix(from, to, prefix) {
  const wire = [];
  await from.ledger.each(prefix, async (c) => {
    const blobs = {};
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await from.blobs.get(h);
      if (b) blobs[h] = Buffer.from(b).toString("base64");
    }
    wire.push({ c, blobs });
  });
  for (const it of JSON.parse(JSON.stringify(wire))) {
    for (const [, b64] of Object.entries(it.blobs)) await to.blobs.put(Uint8Array.from(Buffer.from(b64, "base64")));
    await to.ledger.merge(it.c);
  }
}

async function shakeHands(k1, k2) {
  // Mutual direct bond genesis + tag `friend` + signed shipped rule word
  await k1.call("people.link", [k2.id.traceid, k2.id.pubHex, "friend"]);
  await k2.call("people.link", [k1.id.traceid, k1.id.pubHex, "friend"]);
  await k1.call("bond.word", { sign: true });
  await k2.call("bond.word", { sign: true });
  // Direct virtual pipe to establish real co-signed bond genesis
  const p1to2 = { sid: "p12", pub: k2.id.pubHex, traceid: k2.id.traceid, authed: true, send(h, pay) { setTimeout(() => k2.frames.dispatch(p2to1, h, pay), 1); return true; } };
  const p2to1 = { sid: "p21", pub: k1.id.pubHex, traceid: k1.id.traceid, authed: true, send(h, pay) { setTimeout(() => k1.frames.dispatch(p1to2, h, pay), 1); return true; } };
  k1.p2p.byPub.set(k2.id.pubHex, p1to2);
  k2.p2p.byPub.set(k1.id.pubHex, p2to1);
  LT.Bond.onPeer(k1, p1to2);
  LT.Bond.onPeer(k2, p2to1);
  for (let i = 0; i < 60; i++) {
    const v1 = await k1.call("bond.view"), v2 = await k2.call("bond.view");
    if (v1.bonds.some((b) => b.pub === k2.id.pubHex) && v2.bonds.some((b) => b.pub === k1.id.pubHex)) break;
    await sleep(25);
  }
  await carryPrefix(k1, k2, ["key", k1.id.traceid, k1.id.pubHex, "word"]);
  await carryPrefix(k2, k1, ["key", k2.id.traceid, k2.id.pubHex, "word"]);
  k1.p2p.byPub.delete(k2.id.pubHex);
  k2.p2p.byPub.delete(k1.id.pubHex);
}

// ---- 1. Four-person chain: Liar -- A -- B -- C (A has Liar blocked in every program, C offline at first) ----
const liar = await bootNode("te-liar");
const kA = await bootNode("te-A");
const kB = await bootNode("te-B");
const kC = await bootNode("te-C");

await shakeHands(liar, kA);
await shakeHands(kA, kB);
await shakeHands(kB, kC);
ok((await kA.call("bond.view")).bonds.some((b) => b.pub === liar.id.pubHex), "Liar--A bond active");
ok((await kB.call("bond.view")).bonds.some((b) => b.pub === kA.id.pubHex), "A--B bond active");
ok((await kC.call("bond.view")).bonds.some((b) => b.pub === kB.id.pubHex), "B--C bond active");

// A blocks Liar in every program (sets blocked tag, drops friend tag) — trade channel `bond` stays open!
await kA.call("people.set", [liar.id.traceid, liar.id.pubHex, ["blocked"]]);

// Open a round between Liar and A; Liar signs TWO different pact lines with the SAME (lane, seq)!
const m1 = await kA.call("matter.raise", [{ kind: "te.q", text: "Vote?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["te"] }]);
const rnd = await kA.call("round.open", { at: ["te"], title: "Chain Vote", agenda: [m1.path], who: { pubs: [kA.id.pubHex, liar.id.pubHex] }, rule: { pass: "half" } });
const c1 = await P.open(rnd.pactId, m1.path);
const splitA = { v: 1, by: liar.id.pubHex, realm: P.REALM, lane: "aaaa1111bbbb", seq: 1, body: { pact: rnd.pactId, of: c1.id, out: "yes", was: [], ts: Date.now() } };
splitA.sig = U.hex(await liar.id.sign(R.linePayload(splitA)));
const splitB = { v: 1, by: liar.id.pubHex, realm: P.REALM, lane: "aaaa1111bbbb", seq: 1, body: { pact: rnd.pactId, of: c1.id, out: "no", was: [], ts: Date.now() } };
splitB.sig = U.hex(await liar.id.sign(R.linePayload(splitB)));
await kA.db.writeJSON([...rnd.path, ".l", c1.id, await P.nameOf(splitA)], splitA);
await kA.db.writeJSON([...rnd.path, ".l", c1.id, await P.nameOf(splitB)], splitB);

// A evaluates the round -> LT.Pact.decide finds splits -> AUTOMATICALLY freezes Liar's trade on A and writes key/<A>/echo/<Liar>!
const gA = await kA.call("round.get", { path: rnd.path });
await sleep(80);
const viewA = await kA.call("bond.view");
const edgeALiar = viewA.bonds.find((b) => b.pub === liar.id.pubHex);
ok(gA.agenda[0].tally.splits.length === 1 && edgeALiar && edgeALiar.state === "faded" && viewA.echoes.some((e) => e.who === liar.id.pubHex),
  "1a. A (even with Liar blocked in every program) freezes Liar's trade automatically via LT.Pact -> bond joint");

// Spread along `bond` channel: A -> B (while C is still offline!)
await carryPrefix(kA, kB, ["key", kA.id.traceid, kA.id.pubHex, "echo"]);
await sleep(80);
const viewB = await kB.call("bond.view");
ok(viewB.echoes.some((e) => e.who === liar.id.pubHex), "1b. Proof spreads along trade channel A -> B while C is offline");
ok(!(await kC.call("bond.view")).echoes.some((e) => e.who === liar.id.pubHex), "1c. Offline C has not seen proof yet");

// C comes online and syncs `bond` channel with B -> C freezes trade with Liar too!
await carryPrefix(kB, kC, ["key", kB.id.traceid, kB.id.pubHex, "echo"]);
await sleep(80);
const viewC = await kC.call("bond.view");
ok(viewC.echoes.some((e) => e.who === liar.id.pubHex), "1d. C catches up on reconnect from B and records verified proof freezing Liar");
const sendCheckC = await kC.call("bond.send", { to: liar.id.pubHex, amt: 1000000 });
ok(!sendCheckC.ok && /faded/i.test(sendCheckC.why || ""), "1e. C refuses to trade with frozen Liar");

// ---- 2. Person who has NOT accepted the shipped rule word: votes void, NOT frozen ----
const noWord = await bootNode("te-noword");
await kA.call("people.link", [noWord.id.traceid, noWord.id.pubHex, "friend"]);
const mNW = await kA.call("matter.raise", [{ kind: "te.nw", text: "NW?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["te-nw"] }]);
const rNW = await kA.call("round.open", { at: ["te-nw"], title: "NoWord", agenda: [mNW.path], who: { pubs: [kA.id.pubHex, noWord.id.pubHex] }, rule: { pass: { n: 1 } } });
const cNW = await P.open(rNW.pactId, mNW.path);
const nw1 = { v: 1, by: noWord.id.pubHex, realm: P.REALM, lane: "cccc2222dddd", seq: 1, body: { pact: rNW.pactId, of: cNW.id, out: "yes", was: [], ts: Date.now() } };
nw1.sig = U.hex(await noWord.id.sign(R.linePayload(nw1)));
const nw2 = { v: 1, by: noWord.id.pubHex, realm: P.REALM, lane: "cccc2222dddd", seq: 1, body: { pact: rNW.pactId, of: cNW.id, out: "no", was: [], ts: Date.now() } };
nw2.sig = U.hex(await noWord.id.sign(R.linePayload(nw2)));
await kA.db.writeJSON([...rNW.path, ".l", cNW.id, await P.nameOf(nw1)], nw1);
await kA.db.writeJSON([...rNW.path, ".l", cNW.id, await P.nameOf(nw2)], nw2);
const gNW = await kA.call("round.get", { path: rNW.path });
await sleep(60);
ok(gNW.agenda[0].tally.got === 0 && gNW.agenda[0].tally.splits.length === 1 && !(await kA.call("bond.view")).echoes.some((e) => e.who === noWord.id.pubHex),
  "2. Person who never accepted the shipped rule word: votes are void, trade is NOT frozen");

// ---- 3. Forged proof -> strictly rejected ----
const forged = await kA.call("bond.report", { a: splitA, b: Object.assign({}, splitB, { sig: "00".repeat(64) }) });
ok(!forged.ok, "3. Forged proof strictly rejected by bond.report");

// ---- 4. Valid proof about a stranger nobody knows -> must NOT store, travel, or pile up! ----
const stranger = await bootNode("te-stranger");
await stranger.call("bond.word", { sign: true });
await carryPrefix(stranger, kA, ["key", stranger.id.traceid, stranger.id.pubHex, "word"]);
const stA = { v: 1, by: stranger.id.pubHex, realm: P.REALM, lane: "9999eeee8888", seq: 1, body: { pact: rnd.pactId, of: c1.id, out: "yes", was: [], ts: Date.now() } };
stA.sig = U.hex(await stranger.id.sign(R.linePayload(stA)));
const stB = { v: 1, by: stranger.id.pubHex, realm: P.REALM, lane: "9999eeee8888", seq: 1, body: { pact: rnd.pactId, of: c1.id, out: "no", was: [], ts: Date.now() } };
stB.sig = U.hex(await stranger.id.sign(R.linePayload(stB)));
const stRep = await kA.call("bond.report", { a: stA, b: stB });
// Also try injecting stranger's own echo claim directly into kA's ledger
await stranger.call("bond.report", { a: stA, b: stB }); // stranger knows himself
await carryPrefix(stranger, kA, ["key", stranger.id.traceid, stranger.id.pubHex, "echo"]);
await carryPrefix(kA, kB, ["key", kA.id.traceid, kA.id.pubHex, "echo"]);
await sleep(60);
const aEchoStr = (await kA.call("bond.view")).echoes.some((e) => e.who === stranger.id.pubHex);
const bEchoStr = (await kB.call("bond.view")).echoes.some((e) => e.who === stranger.id.pubHex);
const aOwnClaimStr = (await kA.ledger.at(["key", kA.id.traceid, kA.id.pubHex, "echo", stranger.id.pubHex])).length;
ok(!stRep.ok && !aEchoStr && !bEchoStr && aOwnClaimStr === 0,
  "4. Valid proof about a stranger nobody knows does NOT store, travel, or pile up");

// ---- 5. External 0x wallet split -> votes voided, never emits uncheckable rule.js proof ----
{
  const hwSec = new Uint8Array(32).fill(42), hwAddr = O.addressFromSecret(hwSec).toLowerCase();
  const wp = await P.make({ about: ["w", "x"], who: [hwAddr, kA.id.pubHex], n: 1 }), wc = await P.open(wp.id, ["act"]);
  const wl1 = { v: 1, by: hwAddr, realm: P.REALM, lane: "123456789abc", seq: 1, body: { pact: wp.id, of: wc.id, out: "a", was: [], ts: Date.now() } };
  wl1.sig = await O.signPersonal(hwSec, await P.lineText(wl1));
  const wl2 = { v: 1, by: hwAddr, realm: P.REALM, lane: "123456789abc", seq: 1, body: { pact: wp.id, of: wc.id, out: "b", was: [], ts: Date.now() } };
  wl2.sig = await O.signPersonal(hwSec, await P.lineText(wl2));
  const beforeEchoes = (await kA.call("bond.view")).echoes.length;
  const wd = await P.decide(wp.id, wp.pact, wc, [wl1, wl2], Object.assign(() => null, { k: kA }));
  await sleep(40);
  const afterEchoes = (await kA.call("bond.view")).echoes.length;
  ok(!wd.out && wd.splits.length === 1 && afterEchoes === beforeEchoes,
    "5. Wallet/external line split voids votes and never emits uncheckable rule.js trade proof");
}

// ---- 6. Honest cases: own 2 devices, restored backup, copied profile folder run twice -> ZERO splits! ----
{
  const hId = await LT.deriveIdentity(["honest-copy", "honest-copy", "honest-copy"], "honest@x");
  const d1 = await bootNode("hc-1", hId), d2 = await bootNode("hc-2", hId);
  const restored = await bootNode("hc-restored", hId);
  // Copied profile folder run twice: two kernels starting from the EXACT same persisted local state!
  const copy1 = await bootNode("hc-copy1", hId), copy2 = await bootNode("hc-copy2", hId);
  const hp = await P.make({ about: ["h", "x"], who: [hId.pubHex], n: 1 }), hc = await P.open(hp.id, ["act"]);
  const lines = [];
  for (const [k, out] of [[d1, "a"], [d2, "b"], [restored, "c"], [copy1, "d"], [copy2, "e"]]) {
    lines.push(await LT.Bond.signOwnLine(k, P.REALM, { pact: hp.id, of: hc.id, out, was: [], ts: Date.now() }));
  }
  const lanes = new Set(lines.map((l) => l.lane));
  const dec = await P.decide(hp.id, hp.pact, hc, lines, Object.assign(() => null, { k: d1 }));
  ok(lanes.size === 5 && dec.splits.length === 0 && dec.open.includes(hId.pubHex),
    "6. Own 2 devices + restored backup + copied profile run twice -> 5 distinct lanes, 0 splits, nobody blamed");
}

console.log(`\ntrade-evidence: ${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
