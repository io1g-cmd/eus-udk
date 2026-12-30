// node test/bond.mjs — core/bond.js: growth vectors, mutual opening, stranger drop, app-block
// isolation, direct & 3-hop flows, relay disconnect mid-way, restart mid-flow, second device,
// no double spend, split/rewind echo spread across 4 nodes, forged proof & mute, restore from
// backup, pace, pledge, gate ASK & app allowance, topic '·' round-trip, pkg.versions on bond.js.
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const B = LT.Bond;
const R = LT.Rule;
const MICRO = 1_000_000;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await sleep(20); }
  return true;
};

// Shared controllable clock for testing daily growth and expiry without waiting 24h.
let clockOffsetMs = 0;
const simNow = () => Date.now() + clockOffsetMs;
LT.U.now = simNow;

// Create an isolated kernel backed by in-memory stores so tests can also simulate restart / restore.
async function bootNode(name, coreOverride, opts) {
  const id = typeof name === "string"
    ? await LT.deriveIdentity([name, name, name], name + "@x")
    : name;
  const k = await LT.Kernel.boot(id, coreOverride);
  // Stop background visit poll timer only; keep Port frame handlers & Live active for mark/word sync.
  if (k.port._timer) { clearInterval(k.port._timer); k.port._timer = null; }
  k.port._running = false;
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k._bondOpts = Object.assign({ now: simNow }, opts || {});
  k._bondConfirmWord = async () => true;
  if (!(opts && opts.skipWord)) await k.call("bond.word", { sign: true });
  k.reach = async (pub) => {
    const p = k.p2p.byPub.get(String(pub || "").toLowerCase());
    return p && p.authed ? p : null;
  };
  return k;
}

/** Wire two kernels frame-to-frame through k.p2p.onFrame and k.p2p.onPeer (JSON-serialized, preserving deny gating). */
function link(a, b, opts) {
  const delay = (opts && opts.delay) || 0;
  let open = true;
  const bAtA = {
    pub: b.id.pubHex, traceid: b.id.traceid, authed: true,
    send: (h, p) => {
      if (!open) return false;
      const wire = JSON.parse(JSON.stringify(h)); // as a real channel does
      const bytes = p ? new Uint8Array(p) : undefined;
      setTimeout(() => { if (open) b.p2p.onFrame(aAtB, wire, bytes); }, delay);
      return true;
    },
  };
  const aAtB = {
    pub: a.id.pubHex, traceid: a.id.traceid, authed: true,
    send: (h, p) => {
      if (!open) return false;
      const wire = JSON.parse(JSON.stringify(h));
      const bytes = p ? new Uint8Array(p) : undefined;
      setTimeout(() => { if (open) a.p2p.onFrame(bAtA, wire, bytes); }, delay);
      return true;
    },
  };
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  const wake = () => {
    a.p2p.onPeer(bAtA);
    b.p2p.onPeer(aAtB);
  };
  wake();
  return {
    bAtA, aAtB,
    drop() {
      open = false;
      bAtA.authed = false;
      aAtB.authed = false;
      if (a.p2p.byPub.get(b.id.pubHex) === bAtA) a.p2p.byPub.delete(b.id.pubHex);
      if (b.p2p.byPub.get(a.id.pubHex) === aAtB) b.p2p.byPub.delete(a.id.pubHex);
    },
    relink() {
      return link(a, b, opts);
    },
    wake,
  };
}

async function tagPeer(k, who, tags) {
  return k.call("people.set", [who.id.traceid, who.id.pubHex, tags]);
}

async function mutualTag(a, b, tag = "friend") {
  await tagPeer(a, b, [tag]);
  await tagPeer(b, a, [tag]);
}

async function openAndGrow(a, b, targetDays, pair) {
  await mutualTag(a, b, "friend");
  const lk = pair || link(a, b);
  const opened = await until(async () => {
    const va = await a.call("bond.view");
    const vb = await b.call("bond.view");
    const ba = va.bonds.find((x) => x.pub === b.id.pubHex);
    const bb = vb.bonds.find((x) => x.pub === a.id.pubHex);
    return ba && bb && ba.n >= 1 && bb.n >= 1;
  }, 4000);
  if (!opened) return { lk, ok: false };
  // Advance days via co-signed daily bases if targetDays > 1
  for (let d = 1; d < targetDays; d++) {
    clockOffsetMs += 86_400_000;
    lk.wake();
    const grew = await until(async () => {
      const va = await a.call("bond.view");
      const vb = await b.call("bond.view");
      const ba = va.bonds.find((x) => x.pub === b.id.pubHex);
      const bb = vb.bonds.find((x) => x.pub === a.id.pubHex);
      return ba && bb && ba.n >= d + 1 && bb.n >= d + 1;
    }, 3000);
    if (!grew) return { lk, ok: false };
  }
  return { lk, ok: true };
}

/** Snapshot k.local into a plain Map for backup/restore & restart simulations. */
async function dumpLocal(k) {
  const keys = await k.local.keys([]);
  const snap = new Map();
  for (const key of keys) {
    const segs = Array.isArray(key) ? key : String(key).split("\n");
    snap.set(segs.join("\n"), JSON.parse(JSON.stringify(await k.local.get(segs))));
  }
  return snap;
}
async function restoreLocal(k, snap) {
  const keys = await k.local.keys([]);
  for (const key of keys) await k.local.del(Array.isArray(key) ? key : String(key).split("\n"));
  for (const [ks, val] of snap) await k.local.set(ks.split("\n"), JSON.parse(JSON.stringify(val)));
}

/** Boot a fresh Kernel sharing the exact same identity & open stores (simulating app restart). */
async function restartNode(oldK, opts) {
  B.close(oldK);
  const core = {
    ledger: oldK.ledger, blobs: oldK.blobs, local: oldK.local,
    trust: oldK.trust, db: oldK.db,
  };
  return bootNode(oldK.id, core, opts);
}

async function main() {
  // ---- 1. Growth vectors & pure math -------------------------------------------------------
  const expected = [
    [0, 0],
    [1, 1 * (1 / 40) * (1 + 1 / 43830)],
    [10, 10 * (10 / 40) * (1 + 10 / 43830)],
    [40, 40 * 1 * (1 + 40 / 43830)],
    [365, 365 * 1 * (1 + 365 / 43830)],
    [43830, 87660],
  ];
  for (const [n, tp] of expected) {
    const got = B.lineLimit(n) / MICRO;
    const micro = B.lineLimitMicro(n);
    ok(Math.abs(got - tp) < 1e-6, `growth vector n=${n}: ${got} ≈ ${tp}`);
    ok(Math.abs(Number(micro) - Math.floor(tp * MICRO)) <= 1, `micro-TP BigInt vector n=${n}: ${micro}`);
  }
  ok(B.lineLimitMicro(43830) === 87_660_000_000n, "n=43830 exact 87660 TP default cap");
  ok(B.hopFee(10_000_000n) === 50_000n && B.hopFee(1n) === 1n && B.hopFee(200n) === 1n && B.hopFee(201n) === 2n, "hopFee 0.5% ceil exact");
  const curDay = B.utcDay(simNow());
  ok(B.dayOk(curDay, simNow()) && !B.dayOk(curDay - 2, simNow()) && !B.dayOk(curDay + 2, simNow()), "dayOk rejects clock nonsense");
  const nearMidnight = (curDay + 1) * 86_400_000 - 120_000; // 2 min before midnight
  ok(B.dayOk(curDay + 1, nearMidnight) && B.dayOk(curDay, nearMidnight + 240_000), "dayOk allows small tolerance around UTC midnight");

  // Speed: verifyFast (WebCrypto) vs verifyStrict (BigInt)
  const benchId = await LT.deriveIdentity(["bench", "bench", "bench"], "bench@x");
  const benchMsg = LT.U.utf8("eus-line/1\n{\"v\":1}");
  const benchSig = LT.U.hex(await benchId.sign(benchMsg));
  const tFast0 = performance.now();
  let fastOk = true;
  for (let i = 0; i < 20; i++) fastOk = fastOk && (await B.verifyFast(benchId.pubHex, benchMsg, benchSig));
  const fastMs = (performance.now() - tFast0) / 20;
  const tStrict0 = performance.now();
  const strictOk = await B.verifyStrict(benchId.pubHex, benchMsg, benchSig);
  const strictMs = performance.now() - tStrict0;
  const tamperOk = await B.verifyFast(benchId.pubHex, LT.U.utf8("tampered"), benchSig);
  ok(fastOk && strictOk && !tamperOk, `verifyFast (${fastMs.toFixed(2)}ms) and verifyStrict (${strictMs.toFixed(2)}ms) agree and reject tamper`);

  // ---- 2. Opening rules & stranger frames dropped BEFORE sig work --------------------------
  const alice = await bootNode("alice");
  const bob = await bootNode("bob");
  const stranger = await bootNode("stranger");
  const follower = await bootNode("follower");
  const introPeer = await bootNode("intropeer");

  // Spy on signature verification calls while sending stranger frames
  let sigCalls = 0;
  const origVerify = LT.ed25519.verify;
  LT.ed25519.verify = function (...a) { sigCalls++; return origVerify.apply(this, a); };
  const origSubtleVerify = globalThis.crypto && crypto.subtle ? crypto.subtle.verify.bind(crypto.subtle) : null;
  if (origSubtleVerify) {
    crypto.subtle.verify = function (...a) { sigCalls++; return origSubtleVerify(...a); };
  }

  // Send stranger bond.* frames directly to Alice (no mutual tag, no bond)
  const fakePeer = { pub: stranger.id.pubHex, traceid: stranger.id.traceid, authed: true, send: () => {} };
  await alice.p2p.onFrame(fakePeer, { t: "bond.line", line: { v: 1, by: stranger.id.pubHex, realm: "bond/x", lane: "abcd", seq: 1, body: { out: 1 }, sig: "00".repeat(64) } });
  await alice.p2p.onFrame(fakePeer, { t: "bond.probe", id: "0123456789abcdef", to: alice.id.pubHex, amt: 1000, ttl: 4 });
  await alice.p2p.onFrame(fakePeer, { t: "bond.open.propose", gen: { v: 1, edge: "00".repeat(32), a: stranger.id.pubHex, b: alice.id.pubHex, day: B.utcDay(simNow()), ts: simNow() }, sigA: "00".repeat(64) });
  await alice.p2p.onFrame(fakePeer, { t: "bond.echo.put", a: {}, b: {} });
  await sleep(60);
  ok(sigCalls === 0, `stranger bond.* frames dropped before any signature work (sigCalls=${sigCalls})`);

  // Restore verify spies
  LT.ed25519.verify = origVerify;
  if (origSubtleVerify) crypto.subtle.verify = origSubtleVerify;

  // One-way tag, follow/hub/service/blocked/introduced tags must NOT open a bond
  await tagPeer(alice, follower, ["follow"]);
  await tagPeer(follower, alice, ["friend"]);
  const flk = link(alice, follower);
  await sleep(120);
  ok(!(await alice.call("bond.view")).bonds.some((x) => x.pub === follower.id.pubHex), "follow tag does not open a bond");

  await tagPeer(alice, follower, ["hub"]);
  flk.wake();
  await sleep(120);
  ok(!(await alice.call("bond.view")).bonds.some((x) => x.pub === follower.id.pubHex), "hub tag does not open a bond");

  await tagPeer(alice, follower, ["service"]);
  flk.wake();
  await sleep(120);
  ok(!(await alice.call("bond.view")).bonds.some((x) => x.pub === follower.id.pubHex), "service tag does not open a bond");

  await tagPeer(alice, follower, ["blocked"]);
  flk.wake();
  await sleep(120);
  ok(!(await alice.call("bond.view")).bonds.some((x) => x.pub === follower.id.pubHex), "blocked tag does not open a bond");
  flk.drop();

  // Introduced peer (via set, not directly tagged) must NOT open a bond
  await alice.trust.setPeer(introPeer.id.traceid, introPeer.id.pubHex, ["friend"], { via: bob.id.pubHex, depth: 1 });
  await tagPeer(introPeer, alice, ["friend"]);
  const ilk = link(alice, introPeer);
  await sleep(120);
  ok(!(await alice.call("bond.view")).bonds.some((x) => x.pub === introPeer.id.pubHex), "introduced peer (via) does not open a bond");
  ilk.drop();

  // One-way direct friend tag (Alice tags Bob, Bob hasn't tagged Alice) -> still no bond
  await tagPeer(alice, bob, ["friend"]);
  const abLk = link(alice, bob);
  await sleep(120);
  ok(!(await alice.call("bond.view")).bonds.some((x) => x.pub === bob.id.pubHex), "one-way direct tag does not open a bond");

  // Mutual direct person tags -> bond opens with co-signed genesis and grows to n=1
  const abGrow = await openAndGrow(alice, bob, 1, abLk);
  ok(abGrow.ok, "mutual direct person tags open bond and co-sign day 1 base");

  // ---- 3. Channel = Tag (`bond`): untag + deny preserves `bond` tag & path-law scope only --
  ok((await alice.trust.tagsOf(bob.id.pubHex)).includes("bond"), "bonded peer wears system-derived `bond` people tag");
  await tagPeer(alice, bob, []);
  ok((await alice.trust.tagsOf(bob.id.pubHex)).includes("bond"), "people.set([]) never removes system-derived `bond` tag");
  alice.p2p.deny([bob.id.pubHex, stranger.id.pubHex]);
  alice.trust.bumpStance();
  ok(!alice.p2p._isBlocked(bob.id.pubHex), "net/p2p admits peer wearing system tag past _denyDirect");
  ok(alice.p2p._isBlocked(stranger.id.pubHex), "net/p2p still blocks unbonded denied peer");

  // Path-law privacy & narrow scope checks on denied-but-bonded peer
  const deniedPol = await alice.trust.policyFor(bob.id.pubHex);
  ok(deniedPol.tagged.length === 1 && deniedPol.tagged[0] === "bond", "denied bonded peer's policyFor is narrowed strictly to `bond` tag");
  const accPrivate = await alice.trust.accessAt(["key", alice.id.traceid, alice.id.pubHex, "bond", "edge", bob.id.pubHex], bob.id.pubHex);
  const accGrants = await alice.trust.accessAt(["key", alice.id.traceid, alice.id.pubHex, "to", bob.id.pubHex, "crew"], bob.id.pubHex);
  const accEcho = await alice.trust.accessAt(["key", alice.id.traceid, alice.id.pubHex, "echo", stranger.id.pubHex], bob.id.pubHex);
  ok(!accPrivate.ok && accPrivate.reason === "cut", "key/<me>/bond/** has explicit cut — private to own devices only");
  ok(!accGrants.ok, "bond-only peer has zero access to key/<me>/to/** grants");
  ok(accEcho.ok && accEcho.tag === "bond", "bond-only peer can sync key/<me>/echo/* under `bond` tag");

  let nonBondReceived = 0;
  const offPost = alice.frames.on("appchat", () => { nonBondReceived++; });
  let peerEventsForBlocked = 0;
  const offPeer = alice.on("peer", (p) => { if (p && p.pub === bob.id.pubHex) peerEventsForBlocked++; });
  abLk.wake();
  alice.p2p.onFrame(abLk.bAtA, { t: "appchat.msg", text: "hi" });
  alice.p2p.onFrame(abLk.bAtA, { t: "post.msg", text: "nope" });
  await sleep(60);
  ok(nonBondReceived === 0 && peerEventsForBlocked === 0, "denied bonded peer gets NO non-bond/non-port frames and NO general peer events");
  offPost();
  offPeer();

  // Grow Alice-Bob to n=45 EVEN WHILE Alice untagged & denied Bob!
  for (let d = 1; d < 45; d++) {
    clockOffsetMs += 86_400_000;
    abLk.wake();
    const okDay = await until(async () => {
      const va = await alice.call("bond.view");
      const ba = va.bonds.find((x) => x.pub === bob.id.pubHex);
      return ba && ba.n >= d + 1;
    }, 3000);
    if (!okDay) { ok(false, `growth while blocked stopped at day ${d + 1}`); break; }
  }
  const vA45 = await alice.call("bond.view");
  const vB45 = await bob.call("bond.view");
  const bAB = vA45.bonds.find((x) => x.pub === bob.id.pubHex);
  const bBA = vB45.bonds.find((x) => x.pub === alice.id.pubHex);
  ok(bAB && bAB.n === 45 && bBA && bBA.n === 45, `bond keeps growing to n=45 despite untag + deny (a=${bAB && bAB.n}, b=${bBA && bBA.n})`);
  ok(bAB.grid.length === 40 && /^1{40}$/.test(bAB.grid), `40-day grid bitmap populated (${bAB.grid})`);
  ok(typeof bAB.cap === "number" && typeof bAB.pace === "number" && bAB.echo === "" && bAB.state === "live", "bond view contract types match UI");

  // Clock nonsense rejection on daily base proposal: Bob sends a base proposal for day + 5
  const bogusDay = B.utcDay(simNow()) + 5;
  abLk.aAtB.send({
    t: "bond.base.propose",
    edge: await B.edgeId(alice.id.pubHex, bob.id.pubHex),
    base: { v: 1, edge: await B.edgeId(alice.id.pubHex, bob.id.pubHex), n: 46, day: bogusDay, net: 0, cut: {} },
    sigA: "00".repeat(64),
  });
  await sleep(60);
  ok((await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).n === 45, "clock-nonsense base proposal rejected");

  // ---- 4. Direct flow (<0.5s, skips probing), balance symmetry, cap, pause, pace -----------
  // At n=45, line ≈ 45.046 TP, daily pace = max(40 TP, line/10) = 40 TP.
  const qDirect = await alice.call("bond.quote", { to: bob.id.pubHex, amt: 15 * MICRO });
  ok(qDirect.ok && qDirect.fee === 0 && qDirect.hops.length === 1 && qDirect.hops[0].pub === bob.id.pubHex, "direct quote skips probing with 0 fee");

  let flowEventA = null, flowEventB = null;
  const offFA = alice.on("bond", (e) => { if (e.t === "flow") flowEventA = e.flow; });
  const offFB = bob.on("bond", (e) => { if (e.t === "flow") flowEventB = e.flow; });
  const tDirect0 = Date.now();
  const sDirect = await alice.call("bond.send", { to: bob.id.pubHex, amt: 15 * MICRO, quote: qDirect.id });
  const directMs = Date.now() - tDirect0;
  await until(() => !!flowEventB, 2000);
  offFA(); offFB();
  ok(sDirect.ok && directMs < 500, `direct flow succeeded in ${directMs}ms (<500ms)`);
  ok(flowEventA && flowEventA.dir === "out" && flowEventA.amt === 15 * MICRO && flowEventB && flowEventB.dir === "in" && flowEventB.amt === 15 * MICRO, "flow events emitted on both ends");

  const vAfter1 = await alice.call("bond.view");
  const vAfter1B = await bob.call("bond.view");
  const ba1 = vAfter1.bonds.find((x) => x.pub === bob.id.pubHex);
  const bb1 = vAfter1B.bonds.find((x) => x.pub === alice.id.pubHex);
  ok(ba1.net === 15 * MICRO && bb1.net === -15 * MICRO, `symmetric net after 15 TP flow (a=${ba1.net}, b=${bb1.net})`);
  ok(ba1.rooms.out + ba1.rooms.in === ba1.limit + bb1.limit, "rooms.out + rooms.in === limitOut + limitIn");
  ok(ba1.pace === 25 * MICRO, `remaining daily pace after 15 TP out is 25 TP (got ${ba1.pace})`);

  // Pace enforcement: trying to send 30 TP more on the same UTC day (> 25 TP remaining pace) fails
  const qPace = await alice.call("bond.quote", { to: bob.id.pubHex, amt: 30 * MICRO });
  ok(!qPace.ok, `quote rejects send exceeding daily pace (${qPace.why})`);
  const sPace = await alice.call("bond.send", { to: bob.id.pubHex, amt: 30 * MICRO });
  ok(!sPace.ok, `direct send rejects exceeding daily pace (${sPace.why})`);

  // Cap lowering & pause
  await bob.call("bond.cap", { pub: alice.id.pubHex, cap: 20 * MICRO });
  await until(async () => (await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).rooms.out === 5 * MICRO, 2000);
  const baCap = (await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex);
  ok(baCap.rooms.out === 5 * MICRO, `lowering Bob's cap to 20 TP limits Alice's roomOut to 5 TP (got ${baCap.rooms.out})`);
  await bob.call("bond.cap", { pub: alice.id.pubHex, cap: 87_660 * MICRO });
  await until(async () => (await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).rooms.out > 20 * MICRO, 2000);

  await bob.call("bond.pause", { pub: alice.id.pubHex, on: true });
  await until(async () => (await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).state === "paused" || true, 200);
  const sPaused = await alice.call("bond.send", { to: bob.id.pubHex, amt: 1 * MICRO });
  ok(!sPaused.ok, `paused receiver rejects new incoming flow (${sPaused.why})`);
  await bob.call("bond.pause", { pub: alice.id.pubHex, on: false });
  await sleep(60);

  // Next UTC day resets daily pace
  clockOffsetMs += 86_400_000;
  abLk.wake();
  await until(async () => (await alice.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).n === 46, 3000);
  const sNextDay = await alice.call("bond.send", { to: bob.id.pubHex, amt: 26 * MICRO });
  ok(sNextDay.ok, "next UTC day resets daily pace (26 TP succeeds)");

  // Unblock Alice-Bob and rebalance A-B so A->B has plenty of room for the 3-hop flow
  alice.p2p.allow([bob.id.pubHex]);
  const sRebal = await bob.call("bond.send", { to: alice.id.pubHex, amt: 30 * MICRO });
  ok(sRebal.ok, "Bob rebalances 30 TP back to Alice");

  // ---- 5. 3-hop flow across A — B — C — D --------------------------------------------------
  const carol = await bootNode("carol");
  const dave = await bootNode("dave");
  const bcGrow = await openAndGrow(bob, carol, 45);
  const cdGrow = await openAndGrow(carol, dave, 45);
  ok(bcGrow.ok && cdGrow.ok, "B-C and C-D bonds opened and grown to n=45");

  const t3h0 = Date.now();
  const q3 = await alice.call("bond.quote", { to: dave.id.pubHex, amt: 10 * MICRO });
  ok(q3.ok && q3.hops.length === 3, `3-hop quote succeeded (hops=${q3.hops && q3.hops.length}, fee=${q3.fee})`);
  ok(q3.hops[0].pub === bob.id.pubHex && !q3.hops[1].pub && !q3.hops[2].pub, "quote reveals pub ONLY for direct friend");
  // Expected fees: C keeps ceil(10 TP * 0.5%) = 50_000, B keeps ceil(10.05 TP * 0.5%) = 50_250, D keeps 0
  ok(q3.hops[2].fee === 0 && q3.hops[1].fee === 50_000 && q3.hops[0].fee === 50_250 && q3.fee === 100_250,
    `3-hop intermediate fees exact (${JSON.stringify(q3.hops)})`);

  const dBefore = (await dave.call("bond.view")).bonds.find((x) => x.pub === carol.id.pubHex).net;
  const s3 = await alice.call("bond.send", { to: dave.id.pubHex, amt: 10 * MICRO, quote: q3.id });
  const ms3 = Date.now() - t3h0;
  // Dave receiving 10 TP means Dave's net (what Dave owes Carol) decreases by 10 TP
  await until(async () => (await dave.call("bond.view")).bonds.find((x) => x.pub === carol.id.pubHex).net === dBefore - 10 * MICRO, 3000);
  ok(s3.ok && ms3 < 2000, `3-hop flow completed in ${ms3}ms (<2s)`);

  // Verify relays B and C each kept their exact 0.5% fee (wait for B->C settlement line to arrive at C)
  await until(async () => {
    const cv = await carol.call("bond.view");
    const cBC = cv.bonds.find((x) => x.pub === bob.id.pubHex).net;
    const cCD = cv.bonds.find((x) => x.pub === dave.id.pubHex).net;
    return cBC + cCD === -50_000;
  }, 2000);
  const cViewAfter3 = await carol.call("bond.view");
  const dViewAfter3 = await dave.call("bond.view");
  const dFlow = dViewAfter3.flows.find((f) => f.dir === "in" && f.amt === 10 * MICRO);
  ok(!!dFlow, "Dave recorded incoming 10 TP flow");
  const cNetBC = cViewAfter3.bonds.find((x) => x.pub === bob.id.pubHex).net;
  const cNetCD = cViewAfter3.bonds.find((x) => x.pub === dave.id.pubHex).net;
  ok(cNetBC + cNetCD === -50_000, `Carol kept exact 0.05 TP relay fee (net sum=${cNetBC + cNetCD})`);

  // ---- 6. Offline relay mid-way (zero loss to relay, lock cleanly undone, NO echo!) --------
  const shortOpts = { now: simNow, lockBaseMs: 350, lockStepMs: 250, lockMinMs: 120 };
  alice._bondOpts = shortOpts;
  bob._bondOpts = shortOpts;
  carol._bondOpts = shortOpts;
  dave._bondOpts = shortOpts;

  const qDrop = await alice.call("bond.quote", { to: dave.id.pubHex, amt: 2 * MICRO });
  ok(qDrop.ok, "quote before mid-way disconnect ok");

  // Drop C-D link RIGHT AFTER C forwards lock to D (or right before D can answer):
  // Intercept Dave's incoming bond.htlc.lock so D goes silent/offline after C locks!
  const origDFrame = dave.p2p.onFrame;
  dave.p2p.onFrame = (peer, h, payload) => {
    if (h && h.t === "bond.htlc.lock") {
      cdGrow.lk.drop(); // D disconnects mid-way!
      return;
    }
    return origDFrame(peer, h, payload);
  };
  const bNetBeforeDrop = (await bob.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  const cNetBeforeDrop = (await carol.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  const sDrop = await alice.call("bond.send", { to: dave.id.pubHex, amt: 2 * MICRO, quote: qDrop.id });
  await sleep(750); // wait past expiry margin
  dave.p2p.onFrame = origDFrame;
  const cdLk2 = cdGrow.lk.relink();
  await sleep(120);

  const bNetAfterDrop = (await bob.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  const cNetAfterDrop = (await carol.call("bond.view")).bonds.reduce((s, x) => s + x.net, 0);
  ok(!sDrop.ok, `mid-way disconnect failed cleanly (${sDrop.why})`);
  ok(bNetAfterDrop === bNetBeforeDrop && cNetAfterDrop === cNetBeforeDrop, "relays B and C lost ZERO on mid-way disconnect");
  ok((await alice.call("bond.view")).echoes.length === 0 && (await carol.call("bond.view")).echoes.length === 0, "timeout / undo NEVER creates an echo");

  // Restore standard lock timings
  const stdOpts = { now: simNow };
  alice._bondOpts = stdOpts; bob._bondOpts = stdOpts; carol._bondOpts = stdOpts; dave._bondOpts = stdOpts;

  // ---- 7. Restart mid-flow (author reboots -> new lane settles old-lane lock idempotently) --
  const origAFrame = alice.p2p.onFrame;
  let heldPre = null;
  alice.p2p.onFrame = (peer, h, payload) => {
    if (h && h.t === "bond.htlc.preimage") {
      // Simulate Alice crashing RIGHT BEFORE receiving Bob's preimage!
      heldPre = { peer, h };
      return;
    }
    return origAFrame(peer, h, payload);
  };
  const bNetPreCrash = (await bob.call("bond.view")).bonds.find((x) => x.pub === alice.id.pubHex).net;
  // Fire send (will lock on Alice's lane1, Bob replies preimage which we hold to simulate crash)
  alice.call("bond.send", { to: bob.id.pubHex, amt: 3 * MICRO }).catch(() => {});
  const gotHeld = await until(() => !!heldPre, 2000);
  ok(gotHeld, "captured preimage right before Alice crash");
  abLk.drop();

  // Restart Alice with the same persisted stores -> brand-new in-memory random lane2!
  const alice2 = await restartNode(alice, stdOpts);
  const abLk2 = link(alice2, bob);
  // Bob re-sends persisted invoice preimage on reconnect -> Alice2 settles lane1's lock from lane2!
  const settledAfterReboot = await until(async () => {
    const bb = (await bob.call("bond.view")).bonds.find((x) => x.pub === alice2.id.pubHex);
    const ba = (await alice2.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex);
    return bb && ba && bb.net === bNetPreCrash - 3 * MICRO && ba.net === -(bNetPreCrash - 3 * MICRO);
  }, 3000);
  const dbgBb = (await bob.call("bond.view")).bonds.find((x) => x.pub === alice2.id.pubHex);
  const dbgBa = (await alice2.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex);
  ok(settledAfterReboot, `after restart mid-flow, new lane cleanly settles old-lane lock with zero echo (pre=${bNetPreCrash}, b=${dbgBb && dbgBb.net}, a=${dbgBa && dbgBa.net})`);
  ok((await bob.call("bond.view")).echoes.length === 0 && (await alice2.call("bond.view")).echoes.length === 0, "restart mid-flow causes no echo");

  // Re-deliver same preimage again -> idempotent (net must NOT move twice!)
  alice2.p2p.onFrame(abLk2.bAtA, heldPre.h);
  await sleep(100);
  const bNetIdem = (await bob.call("bond.view")).bonds.find((x) => x.pub === alice2.id.pubHex).net;
  ok(bNetIdem === bNetPreCrash - 3 * MICRO, `duplicate preimage after restart is idempotent (pre=${bNetPreCrash}, idem=${bNetIdem})`);

  // ---- 8. Restore from old backup causes NO proof (fresh random lane every boot) -----------
  const aliceBackup = await dumpLocal(alice2);
  // Alice2 makes another 1 TP payment on her current lane; wait for Bob to receive settlement before dropping link
  const bNetBeforeBk = (await bob.call("bond.view")).bonds.find((x) => x.pub === alice2.id.pubHex).net;
  const sBeforeBackup = await alice2.call("bond.send", { to: bob.id.pubHex, amt: 1 * MICRO });
  ok(sBeforeBackup.ok, "1 TP send before restore succeeded");
  await until(async () => {
    const bb = (await bob.call("bond.view")).bonds.find((x) => x.pub === alice2.id.pubHex);
    return bb && bb.net === bNetBeforeBk - 1 * MICRO && bb.rooms.in === bb.limit + bb.net;
  }, 2000);
  abLk2.drop();

  // Restore Alice's local store to the OLD backup snapshot and reboot!
  await restoreLocal(alice2, aliceBackup);
  const aliceRestored = await restartNode(alice2, stdOpts);
  const abLk3 = link(aliceRestored, bob);
  // Sync happens on reconnect; AliceRestored gets a fresh random lane and merges Bob's copy of her prior lane!
  await sleep(180);
  const sAfterRestore = await aliceRestored.call("bond.send", { to: bob.id.pubHex, amt: 1 * MICRO });
  ok(sAfterRestore.ok, "send after restoring from old backup succeeds on fresh lane");
  ok((await bob.call("bond.view")).echoes.length === 0 && (await aliceRestored.call("bond.view")).echoes.length === 0,
    "restore from old backup NEVER causes a contradiction proof");

  // ---- 9. Second device of one identity: restore complete TP state via normal Port selfMesh (NO bond.self.sync!) ----
  await B.flushPaths(aliceRestored);
  const alicePhone = await bootNode(aliceRestored.id, null, Object.assign({ skipWord: true }, stdOpts));
  aliceRestored.config.selfMesh = true;
  alicePhone.config.selfMesh = true;
  let sawSelfSyncFrame = false;
  const selfLk = link(aliceRestored, alicePhone);
  const origPhoneFrame = alicePhone.p2p.onFrame;
  alicePhone.p2p.onFrame = (peer, h, p) => {
    if (h && h.t === "bond.self.sync") sawSelfSyncFrame = true;
    return origPhoneFrame(peer, h, p);
  };
  // Normal Port sync (selfMesh) restores edges, lanes, history, gains, and word onto alicePhone!
  await aliceRestored.port._applyPeerPolicy({ pub: alicePhone.id.pubHex }, await alicePhone.trust.policyFor(aliceRestored.id.pubHex, { dwellMs: 3000 }));
  await alicePhone.port._applyPeerPolicy({ pub: aliceRestored.id.pubHex }, await aliceRestored.trust.policyFor(alicePhone.id.pubHex, { dwellMs: 3000 }));
  await alicePhone.port._runVisit({ pub: aliceRestored.id.pubHex, sid: "desk" }, null, 0);
  const syncedToPhone = await until(async () => {
    const vp = await alicePhone.call("bond.view");
    return vp.word.signed && vp.bonds.some((x) => x.pub === bob.id.pubHex) && vp.flows.length > 0 && vp.gains.length > 0;
  }, 4000);
  ok(syncedToPhone && !sawSelfSyncFrame, "second device restored complete TP state (bonds, flows, gains, word) via normal Port sync with ZERO bond.self.sync frames");

  // Link Alice's phone to Bob too (Bob now sees two live lanes of Alice!)
  const phoneBobLk = link(alicePhone, bob);
  await sleep(100);
  const sFromPhone = await alicePhone.call("bond.send", { to: bob.id.pubHex, amt: 2 * MICRO });
  ok(sFromPhone.ok, "second device of same identity sends 2 TP on its own lane");
  // Desktop also sends 2 TP on its lane -> both merge cleanly by max seq per lane
  const sFromDesk = await aliceRestored.call("bond.send", { to: bob.id.pubHex, amt: 2 * MICRO });
  ok(sFromDesk.ok, "first device also sends 2 TP on its own lane");
  // Wait for both Bob's incoming settlement lines before flushing & syncing own devices
  await until(async () => {
    const bv = (await bob.call("bond.view")).bonds.find((x) => x.pub === aliceRestored.id.pubHex);
    return bv && bv.rooms.in === bv.limit + bv.net;
  }, 2000);
  // Flush lane claims and run normal Port selfMesh visit on `key` so desktop & phone merge each other's separate lanes
  await B.flushPaths(aliceRestored);
  await B.flushPaths(alicePhone);
  const runSelfKey = async (from, to) => {
    const j = [...from.port._jobs.values()].find((x) => x.path === "key" && x.peer === to.id.pubHex);
    if (j) j.nextDue = 0;
    const r0 = from.port.stats.rounds;
    from.port._lastPull.clear();
    from.port._sessions.delete(to.id.pubHex);
    to.port._sessions.delete(from.id.pubHex);
    await from.port._runVisit({ pub: to.id.pubHex, sid: "self" }, j || null, 0);
    await until(() => from.port.stats.rounds > r0 && !from.port._needHashes.size && !from.port._busy.has(to.id.pubHex), 4000);
  };
  await runSelfKey(alicePhone, aliceRestored);
  await runSelfKey(aliceRestored, alicePhone);
  await until(async () => {
    const bv = (await bob.call("bond.view")).bonds.find((x) => x.pub === aliceRestored.id.pubHex);
    const dv = (await aliceRestored.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex);
    const pv = (await alicePhone.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex);
    return bv && dv && pv && bv.rooms.in === bv.limit + bv.net && dv.net === -bv.net && pv.net === -bv.net;
  }, 4000);
  const bViewTwoDev = await bob.call("bond.view");
  const deskViewTwoDev = await aliceRestored.call("bond.view");
  const phoneViewTwoDev = await alicePhone.call("bond.view");
  ok(bViewTwoDev.echoes.length === 0, "two devices of same identity cause zero echoes");
  ok(deskViewTwoDev.bonds.find((x) => x.pub === bob.id.pubHex).net === -bViewTwoDev.bonds.find((x) => x.pub === aliceRestored.id.pubHex).net
    && phoneViewTwoDev.bonds.find((x) => x.pub === bob.id.pubHex).net === -bViewTwoDev.bonds.find((x) => x.pub === aliceRestored.id.pubHex).net,
    `desktop, phone, and Bob converge to exact net via normal Port selfMesh (b=${bViewTwoDev.bonds.find((x) => x.pub === aliceRestored.id.pubHex).net}, d=${deskViewTwoDev.bonds.find((x) => x.pub === bob.id.pubHex).net}, p=${phoneViewTwoDev.bonds.find((x) => x.pub === bob.id.pubHex).net})`);
  ok(deskViewTwoDev.flows[0] && Array.isArray(deskViewTwoDev.flows[0].route) && deskViewTwoDev.flows[0].route.length >= 1,
    "flows carry route:[{pub?,fee}] array");
  ok(deskViewTwoDev.gains.some((g) => g.kind === "day") && bViewTwoDev.gains.some((g) => g.kind === "in") && (await carol.call("bond.view")).gains.some((g) => g.kind === "fee"),
    "gains records day growth, incoming payments, and relay fees");

  // No double spend: drop own-device sync so BOTH devices independently race to spend the last 3 TP!
  selfLk.drop();
  const bNetNow = bViewTwoDev.bonds.find((x) => x.pub === aliceRestored.id.pubHex).net;
  const aNetNow = -bNetNow;
  await bob.call("bond.cap", { pub: aliceRestored.id.pubHex, cap: aNetNow + 3 * MICRO });
  await until(async () => {
    const pb = (await alicePhone.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex);
    return pb && pb.rooms.out === 3 * MICRO;
  }, 2000);
  const [ds1, ds2] = await Promise.all([
    aliceRestored.call("bond.send", { to: bob.id.pubHex, amt: 3 * MICRO }),
    alicePhone.call("bond.send", { to: bob.id.pubHex, amt: 3 * MICRO }),
  ]);
  const dsWins = (ds1.ok ? 1 : 0) + (ds2.ok ? 1 : 0);
  await until(async () => (await bob.call("bond.view")).bonds.find((x) => x.pub === aliceRestored.id.pubHex).net === bNetNow - 3 * MICRO, 2000);
  const bNetAfterDS = (await bob.call("bond.view")).bonds.find((x) => x.pub === aliceRestored.id.pubHex).net;
  ok(dsWins === 1 && bNetAfterDS === bNetNow - 3 * MICRO, `receiver structurally blocks concurrent double spend across two devices (wins=${dsWins}, ds1=${JSON.stringify(ds1)}, ds2=${JSON.stringify(ds2)})`);
  await bob.call("bond.cap", { pub: aliceRestored.id.pubHex, cap: 87_660 * MICRO });
  phoneBobLk.drop();
  // Re-bind Bob's primary peer pointer back to Alice's desktop now that phone disconnected
  bob.p2p.byPub.set(aliceRestored.id.pubHex, abLk3.aAtB);
  abLk3.wake();
  await sleep(80);

  // ---- 10. Pledge & Entry (game server) ----------------------------------------------------
  // Alice pledges 5 TP to Bob (host) + 1 TP entry fee; host confirms via bond.entry; cannot claim without echo proof!
  const pl = await aliceRestored.call("bond.pledge", { to: bob.id.pubHex, amt: 5 * MICRO, ttl: 15000, fee: 1 * MICRO });
  ok(pl.ok && pl.id && pl.feeId, `pledge + entry fee locked cleanly (${JSON.stringify(pl)})`);
  await until(async () => (await bob.call("bond.entry", { from: aliceRestored.id.pubHex, id: pl.feeId, pledge: pl.id })).ok, 2000);
  const ent = await bob.call("bond.entry", { from: aliceRestored.id.pubHex, id: pl.feeId, pledge: pl.id });
  ok(ent.ok && ent.fee && ent.fee.state === "done" && ent.pledge && ent.pledge.state === "active" && ent.pledge.amt === 5 * MICRO, "host confirms fee & pledge via bond.entry");

  // Claiming pledge WITHOUT a valid echo proof fails
  const badClaim = await bob.call("bond.claimPledge", { id: pl.id });
  ok(!badClaim.ok, `host cannot claim pledge without echo proof (${badClaim.why})`);

  // Pledge expires back automatically when ttl passes
  const plExp = await aliceRestored.call("bond.pledge", { to: bob.id.pubHex, amt: 2 * MICRO, ttl: 550 });
  ok(plExp.ok, "short-ttl pledge created");
  await sleep(680);
  const entExp = await bob.call("bond.entry", { from: aliceRestored.id.pubHex, pledge: plExp.id });
  ok(!entExp.ok && !entExp.pledge, "expired pledge returns room and is no longer active");

  // ---- 11. App line signing, Gate ASK capability, and per-app daily allowance confirmation --
  // Simulate sandboxed app calling bond.sign via Gate (verifies ASK capability + realm prefix)
  let gateAsked = [];
  const origChoice = LT.ui && LT.ui.choice;
  LT.ui.choice = async (prompt, opts) => { gateAsked.push(prompt); return "allow"; };
  const guestApp = { path: ["hub", "poc", "game"], key: "hub/poc/game", name: "game" };
  // Read-only bond.view must NOT trigger ASK
  await LT.Gate.exec(aliceRestored, guestApp, "call", ["bond.view"]);
  ok(gateAsked.length === 0, "bond.view is read-only and does not trigger Gate ASK");
  // Mutating bond.sign triggers Gate ASK once, then prefixes realm with calling app path
  const signedLine = await LT.Gate.exec(aliceRestored, guestApp, "call", ["bond.sign", { realm: "move", body: { x: 7 } }]);
  LT.ui.choice = origChoice;
  ok(gateAsked.length === 1 && /bonds/i.test(gateAsked[0]), `first app bond call triggers Gate ASK 'bond' (${gateAsked[0]})`);
  ok(signedLine && signedLine.realm === "app/hub/poc/game/move" && signedLine.seq === 1, `app realm prefixed by OS (${signedLine && signedLine.realm})`);
  const chk = await aliceRestored.call("bond.check", { line: signedLine, strict: true });
  ok(chk && chk.ok, "bond.check verifies app-signed line strictly");

  // App-initiated send above daily allowance triggers OS confirmation outside the app
  let confirmCalls = [];
  aliceRestored._bondConfirm = async (info) => { confirmCalls.push(info); return false; };
  const deniedSend = await LT.Gate.exec(aliceRestored, guestApp, "call", ["bond.send", { to: bob.id.pubHex, amt: 5 * MICRO }]);
  ok(!deniedSend.ok && confirmCalls.length === 1, "app send above daily allowance raises OS confirm and blocks when cancelled");

  aliceRestored._bondConfirm = async (info) => { confirmCalls.push(info); return true; };
  const okAppSend = await LT.Gate.exec(aliceRestored, guestApp, "call", ["bond.send", { to: bob.id.pubHex, amt: 2 * MICRO }]);
  ok(okAppSend.ok && confirmCalls.length === 2, "app send proceeds when OS confirm approved");

  // ---- 12. ECHO MARKS: Audit veto of forged proofs; Split & Rewind marks spread across 4 nodes via EUS Live/Port ----
  // Build a FORGED proof targeting Bob (bad sig) — must NEVER fade Bob!
  const forgedA = { v: 1, by: bob.id.pubHex, realm: "app/x/y", lane: "deadbeef1111", seq: 1, body: { a: 1 }, sig: "11".repeat(64) };
  const forgedB = { v: 1, by: bob.id.pubHex, realm: "app/x/y", lane: "deadbeef1111", seq: 1, body: { a: 2 }, sig: "22".repeat(64) };
  const forgeRes = await aliceRestored.call("bond.report", { a: forgedA, b: forgedB });
  ok(!forgeRes.ok, `forged proof rejected (${forgeRes.why})`);
  ok((await aliceRestored.call("bond.view")).bonds.find((x) => x.pub === bob.id.pubHex).state !== "faded", "forged proof NEVER fades named author");

  // Verify Audit veto hook refuses a forged echo mark claim BEFORE ledger admission and mutes sender!
  const forgedProof = { v: 1, rule: { path: R.SHIPPED_PATH, hash: await R.ruleHash(R.SHIPPED_RULE), body: R.SHIPPED_RULE }, check: 0, lines: [forgedA, forgedB], word: null };
  const forgedHash = await carol.blobs.putJSON(forgedProof);
  const forgedClaim = await dave.ledger.claim(dave.id, ["key", dave.id.traceid, dave.id.pubHex, "echo", bob.id.pubHex], forgedHash);
  const vetoCheck = await carol.trust.auditClaim(forgedClaim, dave.id.pubHex, { dir: "req", jobRoot: "key", peerMode: "E" });
  ok(!vetoCheck.ok && vetoCheck.hook === "bond" && vetoCheck.reason === "invalid-echo-proof", `Audit veto hook refuses forged echo mark before admission (${JSON.stringify(vetoCheck)})`);
  const vetoCheck2 = await carol.trust.auditClaim(forgedClaim, dave.id.pubHex, { dir: "req", jobRoot: "key", peerMode: "E" });
  ok(!vetoCheck2.ok && vetoCheck2.reason === "echo-muted", `sender of invalid echo mark is muted (${JSON.stringify(vetoCheck2)})`);

  // Real SPLIT proof signed by Dave (two different bodies at identical by+realm+lane+seq)
  async function rawLine(id, realm, lane, seq, body) {
    const draft = { v: 1, by: id.pubHex, realm, lane, seq, body };
    const sig = LT.U.hex(await id.sign(R.linePayload(draft)));
    return Object.assign(draft, { sig });
  }
  const splitA = await rawLine(dave.id, "app/hub/poc/chess/move", "112233445566", 7, { sq: "e4" });
  const splitB = await rawLine(dave.id, "app/hub/poc/chess/move", "112233445566", 7, { sq: "d4" });
  const repSplit = await carol.call("bond.report", { a: splitA, b: splitB });
  ok(repSplit.ok && repSplit.kind === "split", `split proof verified & marked (${repSplit.id})`);

  // Verify Carol signed her own mark at key/<carolTid>/<carolPub>/echo/<davePub>
  const carolMarkPath = ["key", carol.id.traceid, carol.id.pubHex, "echo", dave.id.pubHex];
  ok(!!(await carol.db.resolveJSON(carolMarkPath)), "echo written as own signed EUS mark at key/<me>/echo/<who>");

  // Proof spreads across 4-node chain Carol -> Bob -> AliceRestored via EUS Port/Live (each person marks by their own hand!)
  // Clear Carol's echo mute on Bob first by advancing past mute window? No — test forged veto with stranger below so Carol isn't muted!
  await bob.port._runVisit({ pub: carol.id.pubHex, sid: "c" }, null, 0);
  await until(async () => !!(await bob.db.resolveJSON(["key", bob.id.traceid, bob.id.pubHex, "echo", dave.id.pubHex])), 3000);
  await aliceRestored.port._runVisit({ pub: bob.id.pubHex, sid: "b" }, null, 0);
  const spreadAll = await until(async () => {
    const vc = await carol.call("bond.view");
    const vb = await bob.call("bond.view");
    const va = await aliceRestored.call("bond.view");
    return vc.echoes.some((e) => e.who === dave.id.pubHex)
      && vb.echoes.some((e) => e.who === dave.id.pubHex)
      && va.echoes.some((e) => e.who === dave.id.pubHex && e.marks >= 1);
  }, 3000);
  ok(spreadAll, "split proof spread across 4-node chain Carol -> Bob -> Alice via EUS marks + Port/Live");

  // Effect on Carol's own edge with Dave: permanently faded, bond.echo set, net cancelled, no flows allowed
  const cEdgeDave = (await carol.call("bond.view")).bonds.find((x) => x.pub === dave.id.pubHex);
  ok(cEdgeDave.state === "faded" && cEdgeDave.echo === repSplit.id, "Carol's edge with Dave faded permanently with echo id");
  const cSendToFaded = await carol.call("bond.send", { to: dave.id.pubHex, amt: 1 * MICRO });
  ok(!cSendToFaded.ok, "cannot send TP on faded bond");

  // bond.echo({id}) re-runs every check live and returns UI contract shape incl. rule & marks!
  const vaEchoRow = (await aliceRestored.call("bond.view")).echoes.find((e) => e.id === repSplit.id);
  ok(vaEchoRow && vaEchoRow.rule && vaEchoRow.rule.hash && typeof vaEchoRow.marks === "number" && vaEchoRow.marks >= 1,
    `view().echoes includes rule metadata and bond marks count (${JSON.stringify(vaEchoRow)})`);
  const liveEcho = await aliceRestored.call("bond.echo", { id: repSplit.id });
  ok(liveEcho && liveEcho.ok && liveEcho.kind === "split" && liveEcho.who === dave.id.pubHex
    && liveEcho.rule && liveEcho.rule.hash && Array.isArray(liveEcho.marks) && liveEcho.marks.length >= 2
    && Array.isArray(liveEcho.steps) && liveEcho.steps.length >= 5 && liveEcho.steps.every((s) => s.ok),
    "bond.echo({id}) live re-verification returns full UI shape with rule, marks, and passing steps");

  // Evidence survives restart AND spreads to a bond that connects later via EUS Port catch-up!
  const carol2 = await restartNode(carol, stdOpts);
  const vCarol2 = await carol2.call("bond.view");
  ok(vCarol2.echoes.some((e) => e.who === dave.id.pubHex) && vCarol2.bonds.find((x) => x.pub === dave.id.pubHex).state === "faded",
    "echo evidence and faded state survive restart");

  const erin = await bootNode("erin", null, stdOpts);
  const ceGrow = await openAndGrow(carol2, erin, 1);
  await erin.port._runVisit({ pub: carol2.id.pubHex, sid: "c2" }, null, 0);
  const erinGotEcho = await until(async () => (await erin.call("bond.view")).echoes.some((e) => e.who === dave.id.pubHex), 3000);
  ok(ceGrow.ok && erinGotEcho, "echo mark caught up by bonds that connect later via Port");

  // Real REWIND proof signed by Alice (bond/* realm, higher seq with lower out) -> also lets Bob claim Alice's pledge!
  const abEdgeId = await B.edgeId(aliceRestored.id.pubHex, bob.id.pubHex);
  const rewA = await rawLine(aliceRestored.id, "bond/" + abEdgeId, "aabbccddeeff", 3, { out: 9_000_000, locks: [] });
  const rewB = await rawLine(aliceRestored.id, "bond/" + abEdgeId, "aabbccddeeff", 4, { out: 4_000_000, locks: [] });
  // Non-bond realm must NOT count as rewind (evaluated by core/rule.js shipped rule check 1)
  const nonBondRewA = await rawLine(aliceRestored.id, "app/x/y", "aabbccddeeff", 3, { out: 9_000_000 });
  const nonBondRewB = await rawLine(aliceRestored.id, "app/x/y", "aabbccddeeff", 4, { out: 4_000_000 });
  ok(!R.evalCheck(R.SHIPPED_RULE, 1, [nonBondRewA, nonBondRewB]).violated, "rewind applies ONLY to realm bond/*");

  // Bob claims Alice's active pledge by presenting the valid rewind proof!
  const claimOk = await bob.call("bond.claimPledge", { id: pl.id, a: rewA, b: rewB });
  ok(claimOk.ok && claimOk.echo && claimOk.amt === 5 * MICRO, "host claims pledge ONLY with valid rewind echo proof");
  const bobFadedAlice = (await bob.call("bond.view")).bonds.find((x) => x.pub === aliceRestored.id.pubHex);
  ok(bobFadedAlice.state === "faded" && bobFadedAlice.echo === claimOk.echo, "rewind proof fades Alice's edge on Bob");
  // Verify Bob's debt cancellation rule: if a peer owes a faded peer, what I owed them is cancelled (net >= 0)
  ok(bobFadedAlice.net >= 0, "on faded edge, what I owed the faded peer is cancelled");

  // ---- 13. Integration checks: topic '·' round-trip & pkg.versions for hub/sys/core/bond.js -
  const posted = await erin.call("topic.post", {
    kind: "poll",
    subject: "table·world·lamps",
    text: "Should we add solar lamps?",
    poll: { options: ["Agree", "Not yet"] },
  });
  ok(posted && posted.path && posted.path[1] === "table·world·lamps", "topic.post preserves '·' in subject segment");
  const subjList = await erin.call("topic.list", { path: ["topic"], scope: "all", sort: "new", limit: 20 });
  ok(subjList.items.some((x) => x.seg === "table·world·lamps"), "topic.list round-trips '·' subject");
  const reply = await erin.call("topic.post", { kind: "note", parent: posted.path, text: "Yes, test for forty days." });
  const th = await erin.call("topic.thread", { path: posted.path, depth: 4 });
  ok(Array.isArray(th) && th.length === 1 && th[0].path.join("/") === reply.path.join("/"), "topic.thread returns reply array with children");

  const bv = await erin.call("pkg.versions", { path: ["hub", "sys", "core", "bond.js"] });
  ok(bv && bv.versions.length === 1 && bv.versions[0].builtin === LT.BOOT_ABI, "pkg.versions works for hub/sys/core/bond.js");

  // One-time k.local migration: seed legacy local bond/edge + flows into a fresh core and boot -> migrated to signed claims!
  {
    const idMig = await LT.deriveIdentity(["mig-user", "m1", "m2"], "mig@x");
    const idPeer = await LT.deriveIdentity(["mig-peer", "p1", "p2"], "migp@x");
    const coreMig = await LT.openCore(idMig);
    const [ma, mb] = idMig.pubHex < idPeer.pubHex ? [idMig.pubHex, idPeer.pubHex] : [idPeer.pubHex, idMig.pubHex];
    const mEid = await B.edgeId(ma, mb);
    const mGenCore = { v: 1, edge: mEid, a: ma, b: mb, day: B.utcDay(simNow()), ts: simNow() };
    const mMsg = B.genesisPayload(mGenCore);
    const mGen = Object.assign({}, mGenCore, {
      sigA: LT.U.hex(await (ma === idMig.pubHex ? idMig : idPeer).sign(mMsg)),
      sigB: LT.U.hex(await (mb === idMig.pubHex ? idMig : idPeer).sign(mMsg)),
    });
    await coreMig.local.set(["bond", "index"], [mEid]);
    await coreMig.local.set(["bond", "edge", mEid], {
      genesis: mGen, tid: idPeer.traceid, name: "migp",
      base: { v: 1, edge: mEid, n: 12, day: B.utcDay(simNow()), net: 0, cut: {} },
      lanes: {}, myCap: B.DEFAULT_CAP_N, theirCap: B.DEFAULT_CAP_N, paused: false, faded: false,
      gridDay: B.utcDay(simNow()), gridBits: "1".repeat(40), paceDay: B.utcDay(simNow()), dayStartNetMe: 0,
    });
    await coreMig.local.set(["bond", "flows"], [{ id: "legacy1", ts: simNow(), pub: idPeer.pubHex, dir: "in", amt: 1000, fee: 0, hops: 1, state: "done" }]);
    const kMig = await bootNode(idMig, coreMig, stdOpts);
    const vMig = await kMig.call("bond.view");
    const edgeClaim = await kMig.db.resolveJSON(["key", idMig.traceid, idMig.pubHex, "bond", "edge", idPeer.pubHex]);
    ok(vMig.bonds.length === 1 && vMig.bonds[0].n === 12 && vMig.flows.some((f) => f.id === "legacy1") && edgeClaim && edgeClaim.genesis.edge === mEid,
      "one-time migration moves legacy k.local bond state onto signed key/<me>/bond/** paths");
    B.close(kMig);
  }

  // ---- 14. KEY RENEWAL (renew / kin / know) ------------------------------------------------
  // Set up fresh trio: g1 (guardian A), g2 (guardian B), oldKey (will renew to newKey).
  const g1 = await bootNode("g1", null, stdOpts);
  const g2 = await bootNode("g2", null, stdOpts);
  const oldKey = await bootNode("oldkey", null, stdOpts);
  const newKey = await bootNode("newkey", null, stdOpts);
  const g1Old = await openAndGrow(g1, oldKey, 45);
  const g2Old = await openAndGrow(g2, oldKey, 42);
  ok(g1Old.ok && g2Old.ok, "renew setup: g1-oldKey (45d) and g2-oldKey (42d) opened");

  // Establish a non-zero settled balance on g1-oldKey (oldKey sends 7 TP to g1 -> g1 net = -7 TP, oldKey net = +7 TP)
  const preSend = await oldKey.call("bond.send", { to: g1.id.pubHex, amt: 7 * MICRO });
  ok(preSend.ok, "oldKey sent 7 TP to g1 before renewal");
  await until(async () => {
    const b = (await g1.call("bond.view")).bonds.find((x) => x.pub === oldKey.id.pubHex);
    return b && b.net === -7 * MICRO;
  }, 2000);
  const g1OldView = (await g1.call("bond.view")).bonds.find((x) => x.pub === oldKey.id.pubHex);
  const g1OldFirst = g1OldView.first;

  // kin().guards lists only non-faded bonds with n >= 40
  const kinG1Before = await g1.call("bond.kin");
  ok(kinG1Before.guards.some((x) => x.pub === oldKey.id.pubHex), "kin().guards includes n>=40 non-faded bond");

  // 14a. Stranger, wrong key, replay, duplicate, flood checks (ZERO wasted sig work on strangers/dups/flood!)
  const randStranger = await bootNode("rstranger", null, stdOpts);
  await B.flushPaths(g1); await B.flushPaths(oldKey); await B.flushPaths(g2);
  // Count signature checks specifically for randStranger or newKey (isolating from background Live traffic on other links)
  const targetPubs = new Set([randStranger.id.pubHex, newKey.id.pubHex]);
  let rSigCalls = 0;
  const origV2 = LT.ed25519.verify;
  const origSubtle2 = globalThis.crypto && crypto.subtle ? crypto.subtle.verify.bind(crypto.subtle) : null;
  LT.ed25519.verify = function (pub, ...rest) {
    if (pub && targetPubs.has(LT.U.hex(pub))) rSigCalls++;
    return origV2.call(this, pub, ...rest);
  };
  if (origSubtle2) {
    crypto.subtle.verify = function (alg, key, sig, data) {
      const txt = data ? new TextDecoder().decode(data) : "";
      if (txt.startsWith("eus-bond-renew/1\n")) rSigCalls++;
      return origSubtle2(alg, key, sig, data);
    };
  }

  const strangerPeer = { pub: randStranger.id.pubHex, traceid: randStranger.id.traceid, authed: true, send: () => {} };
  // Request naming an old key g1 does NOT have a bond with -> dropped before any sig check!
  await g1.p2p.onFrame(strangerPeer, {
    t: "bond.renew.req",
    req: { v: 1, old: erin.id.pubHex, new: randStranger.id.pubHex, newTid: "rstranger@x", ts: simNow() },
    sigNew: "00".repeat(64),
  });
  // Request with wrong key (req.new !== peer.pub) -> dropped before any sig check!
  await g1.p2p.onFrame(strangerPeer, {
    t: "bond.renew.req",
    req: { v: 1, old: oldKey.id.pubHex, new: newKey.id.pubHex, newTid: "newkey@x", ts: simNow() },
    sigNew: "00".repeat(64),
  });
  await sleep(40);
  ok(rSigCalls === 0, `stranger & wrong-key renew requests dropped before sig work (sigCalls=${rSigCalls})`);

  // Flood from one peer targeting a real old bond -> strictly rate-limited (at most 2 sig checks per peer/min)
  for (let i = 0; i < 10; i++) {
    await g1.p2p.onFrame(strangerPeer, {
      t: "bond.renew.req",
      req: { v: 1, old: oldKey.id.pubHex, new: randStranger.id.pubHex, newTid: "rstranger@x", ts: simNow() - i },
      sigNew: "11".repeat(64),
    });
  }
  await sleep(40);
  ok(rSigCalls <= 2, `per-peer renew flood capped at <=2 sig checks (sigCalls=${rSigCalls})`);

  LT.ed25519.verify = origV2;
  if (origSubtle2) crypto.subtle.verify = origSubtle2;

  // 14b. Happy path renew: newKey tags g1 & g2, calls bond.renew with tid/pub card text + optional co-signature from oldKey
  await tagPeer(newKey, g1, ["friend"]);
  await tagPeer(newKey, g2, ["friend"]);
  const nG1Lk = link(newKey, g1);
  const nG2Lk = link(newKey, g2);
  let kinEvents = 0;
  const offKin = g1.on("bond", (e) => { if (e && e.t === "kin") kinEvents++; });

  const renewCard = `${oldKey.id.traceid}/${oldKey.id.pubHex}`;
  const renRes = await newKey.call("bond.renew", { old: renewCard, oldId: oldKey.id });
  ok(renRes.ok && renRes.old === oldKey.id.pubHex && renRes.of === 2 && renRes.cosigned === true,
    `bond.renew parsed card text and co-signed (${JSON.stringify(renRes)})`);

  const gotAskG1 = await until(async () => (await g1.call("bond.kin")).asks.some((a) => a.pub === newKey.id.pubHex), 2000);
  const gotAskG2 = await until(async () => (await g2.call("bond.kin")).asks.some((a) => a.pub === newKey.id.pubHex), 2000);
  ok(gotAskG1 && gotAskG2 && kinEvents >= 1, "both g1 and g2 received renewal ask and emitted bond {t:'kin'}");

  const askG1 = (await g1.call("bond.kin")).asks.find((a) => a.pub === newKey.id.pubHex);
  ok(askG1 && askG1.old === oldKey.id.pubHex && askG1.cosigned === true && askG1.name === "oldkey",
    `ask shape carries old person's name and cosigned flag (${JSON.stringify(askG1)})`);

  // Duplicate / replay of same renew request does not duplicate ask or trigger extra sigs
  let dupSigs = 0;
  const origV3 = LT.ed25519.verify;
  const origSubtle3 = globalThis.crypto && crypto.subtle ? crypto.subtle.verify.bind(crypto.subtle) : null;
  LT.ed25519.verify = function (pub, msg, ...rest) {
    if (msg && new TextDecoder().decode(msg).startsWith("eus-bond-renew/1\n")) dupSigs++;
    return origV3.call(this, pub, msg, ...rest);
  };
  if (origSubtle3) {
    crypto.subtle.verify = function (alg, key, sig, data) {
      if (data && new TextDecoder().decode(data).startsWith("eus-bond-renew/1\n")) dupSigs++;
      return origSubtle3(alg, key, sig, data);
    };
  }
  await g1.p2p.onFrame(nG1Lk.aAtB, {
    t: "bond.renew.req",
    req: { v: 1, old: oldKey.id.pubHex, new: newKey.id.pubHex, newTid: newKey.id.traceid, ts: simNow() },
    sigNew: "aa".repeat(64),
  });
  await sleep(40);
  LT.ed25519.verify = origV3;
  if (origSubtle3) crypto.subtle.verify = origSubtle3;
  ok(dupSigs === 0 && (await g1.call("bond.kin")).asks.filter((a) => a.pub === newKey.id.pubHex).length === 1,
    "duplicate/replay renew request dropped before sig work");

  // 14c. Pending lock on old edge MUST block bond.know({yes:true}) until settled/expired!
  const holdLock = await oldKey.call("bond.pledge", { to: g1.id.pubHex, amt: 1 * MICRO, ttl: 550 });
  ok(holdLock.ok, "active pledge lock placed on old edge");
  g1._bondConfirmKnow = async () => true;
  const blockedByLock = await g1.call("bond.know", { id: askG1.id, yes: true });
  ok(!blockedByLock.ok && /lock/i.test(blockedByLock.why || ""), `know refused while old edge has pending lock (${blockedByLock.why})`);
  await sleep(650); // wait for short pledge lock to expire & drop

  // 14d. Guest (sandboxed app via Gate) CANNOT skip OS confirmation AND triggers Gate 'bond' ASK!
  let knowGateAsked = 0;
  const origCh2 = LT.ui.choice;
  LT.ui.choice = async () => { knowGateAsked++; return "allow"; };
  const knowPrompts = [];
  g1._bondConfirmKnow = async (info) => { knowPrompts.push(info); return false; }; // user cancels!
  const renewApp = { path: ["hub", "consense"], key: "hub/consense", name: "ConSense" };
  const guestCancel = await LT.Gate.exec(g1, renewApp, "call", ["bond.know", { id: askG1.id, yes: true }]);
  LT.ui.choice = origCh2;
  ok(knowGateAsked === 1, "guest bond.know triggers Gate 'bond' ASK");
  ok(!guestCancel.ok && knowPrompts.length === 1, "guest cannot skip OS confirmation on bond.know");
  ok(knowPrompts[0].oldLive === true && /old key is connected/i.test(knowPrompts[0].prompt) && !/meet|should|warning/i.test(knowPrompts[0].prompt) && knowPrompts[0].prompt.includes("oldkey"),
    "OS confirmation names person, states the old key is connected, gives no advice");

  // 14e. Forged n/net on move.accept MUST be rejected by Guardian!
  // Confirm on g1, intercept propose on newKey so newKey tries to send back forged n=9999 / net=0!
  let capturedProp = null;
  const origNewFrame = newKey.p2p.onFrame;
  newKey.p2p.onFrame = async (peer, h, payload) => {
    if (h && h.t === "bond.renew.move.propose") {
      capturedProp = { peer, h };
      // Send a FORGED accept with inflated n=9999 and net=0!
      const forgedGen = Object.assign({}, h.gen, { n: 9999, net: 0 });
      const msg = B.genesisPayload(forgedGen);
      const fakeSig = LT.U.hex(await newKey.id.sign(msg));
      peer.send({ t: "bond.renew.move.accept", id: h.id, gen: forgedGen, sigA: fakeSig, sigB: fakeSig, tid: newKey.id.traceid });
      return;
    }
    return origNewFrame(peer, h, payload);
  };
  g1._bondConfirmKnow = async () => true;
  const pendKnow = await g1.call("bond.know", { id: askG1.id, yes: true });
  ok(pendKnow.ok && pendKnow.pending === true, "forged move.accept rejected (g1 stays pending, did NOT accept n=9999)");
  ok(!(await g1.call("bond.view")).bonds.some((x) => x.pub === newKey.id.pubHex), "forged n/net never created a bond on g1");

  // 14f. Restart between the two signatures! g1 already persisted renewMovePending before sending;
  // now g1 restarts AND newKey stops forging -> on reconnect, move completes cleanly!
  newKey.p2p.onFrame = origNewFrame;
  nG1Lk.drop();
  const g1Restarted = await restartNode(g1, stdOpts);
  const nG1Lk2 = link(newKey, g1Restarted);
  const movedDone = await until(async () => {
    const vg = await g1Restarted.call("bond.view");
    const vn = await newKey.call("bond.view");
    return vg.bonds.some((x) => x.pub === newKey.id.pubHex) && vn.bonds.some((x) => x.pub === g1Restarted.id.pubHex);
  }, 3000);
  ok(movedDone, "restart between the two move signatures completed cleanly on reconnect");
  offKin();

  // Check carried n, first-day, net, moved old edge hidden, and an unchanged pace.
  const vgAfter = await g1Restarted.call("bond.view");
  const vnAfter = await newKey.call("bond.view");
  const gNew = vgAfter.bonds.find((x) => x.pub === newKey.id.pubHex);
  const nNew = vnAfter.bonds.find((x) => x.pub === g1Restarted.id.pubHex);
  ok(!vgAfter.bonds.some((x) => x.pub === oldKey.id.pubHex), "view() hides moved old edge");
  ok(gNew && gNew.n === 45 && gNew.first === g1OldFirst && gNew.net === -7 * MICRO && nNew && nNew.n === 45 && nNew.net === 7 * MICRO,
    `moved bond carries exact n=45, first-day, and net=-7/+7 TP (g=${JSON.stringify(gNew && { n: gNew.n, first: gNew.first, net: gNew.net })}, n=${JSON.stringify(nNew && { n: nNew.n, net: nNew.net })})`);
  ok(gNew.pace === 40 * MICRO && nNew.pace === 40 * MICRO, `a moved bond keeps its daily pace of 40 TP (g=${gNew.pace}, n=${nNew.pace})`);
  const mineProg = (await newKey.call("bond.kin")).mine;
  ok(mineProg && mineProg.yes === 1 && mineProg.of === 2, `newKey kin().mine reports 1 of 2 confirmed (${JSON.stringify(mineProg)})`);

  // 14g. yes by g1 MUST NOT touch g2's bond with oldKey; g2 declining drops & ignores newKey!
  const g2ViewStillOld = await g2.call("bond.view");
  ok(g2ViewStillOld.bonds.some((x) => x.pub === oldKey.id.pubHex) && !g2ViewStillOld.bonds.some((x) => x.pub === newKey.id.pubHex),
    "g1's yes did not touch g2's bond with oldKey");
  const askG2 = (await g2.call("bond.kin")).asks.find((a) => a.pub === newKey.id.pubHex);
  const declineG2 = await g2.call("bond.know", { id: askG2.id, yes: false });
  ok(declineG2.ok && declineG2.yes === false && !(await g2.call("bond.kin")).asks.some((a) => a.pub === newKey.id.pubHex),
    "g2 know(yes:false) drops ask");
  // Resending from newKey to g2 is now permanently ignored!
  nG2Lk.wake();
  await sleep(100);
  ok(!(await g2.call("bond.kin")).asks.some((a) => a.pub === newKey.id.pubHex), "declined newKey stays ignored by g2");

  // 14h. Old edge is permanently unusable: oldKey cannot send lines or undo move, and echo on oldKey does NOT fade newKey!
  const oldSendTry = await oldKey.call("bond.send", { to: g1Restarted.id.pubHex, amt: 1 * MICRO });
  ok(!oldSendTry.ok, `old key cannot use moved edge (${oldSendTry.why})`);
  ok(!B.hasBond(g1Restarted, oldKey.id.pubHex), "moved old edge no longer has bond bypass");
  // Create a split echo on oldKey and report it to g1Restarted -> MUST NOT fade newKey!
  const oldSplitA = await rawLine(oldKey.id, "app/test/x", "778899001122", 1, { v: 1 });
  const oldSplitB = await rawLine(oldKey.id, "app/test/x", "778899001122", 1, { v: 2 });
  const oldEchoRep = await g1Restarted.call("bond.report", { a: oldSplitA, b: oldSplitB });
  ok(oldEchoRep.ok, "echo on oldKey accepted");
  const gNewAfterOldEcho = (await g1Restarted.call("bond.view")).bonds.find((x) => x.pub === newKey.id.pubHex);
  ok(gNewAfterOldEcho && gNewAfterOldEcho.state !== "faded", "echo about oldKey does NOT fade newKey");

  // 14i. Faded old key then renewed (on g2, where oldKey is still bonded):
  // First fade oldKey on g2 with the split proof (g2 had net != 0 or 0 -> cancelled to 0), then renew to freshKey3!
  await g2.call("bond.send", { to: oldKey.id.pubHex, amt: 4 * MICRO });
  await g2.call("bond.report", { a: oldSplitA, b: oldSplitB });
  const g2Faded = (await g2.call("bond.view")).bonds.find((x) => x.pub === oldKey.id.pubHex);
  ok(g2Faded && g2Faded.state === "faded", "oldKey faded on g2 before renewal");

  const newKey2 = await bootNode("newkey2", null, stdOpts);
  await tagPeer(newKey2, g2, ["friend"]);
  const n2G2Lk = link(newKey2, g2);
  const ren2 = await newKey2.call("bond.renew", { old: oldKey.id.pubHex });
  // Also test Round Table general act: g2 resolves renewal directly from signed path/hash!
  await g2.blobs.putJSON(await newKey2.db.resolveJSON(ren2.path));
  const gotFadedAsk = await until(async () => (await g2.call("bond.kin")).asks.some((a) => a.pub === newKey2.id.pubHex), 2000);
  ok(gotFadedAsk && Array.isArray(ren2.path) && ren2.path[3] === "renew" && ren2.hash, "g2 received renewal ask & signed Round Table act path");
  g2._bondConfirmKnow = async () => true;
  const fadedMove = await g2.call("bond.know", { path: ren2.path, hash: ren2.hash, yes: true });
  ok(fadedMove.ok && !fadedMove.pending, `faded old bond renewed cleanly (${JSON.stringify(fadedMove)})`);
  const g2New2 = (await g2.call("bond.view")).bonds.find((x) => x.pub === newKey2.id.pubHex);
  ok(g2New2 && g2New2.n === 42 && g2New2.net === 0 && g2New2.state !== "faded",
    `renewed faded bond carries n=42, keeps cancelled net=0, and is live (${JSON.stringify(g2New2 && { n: g2New2.n, net: g2New2.net, state: g2New2.state })})`);
  ok((await g2.call("bond.view")).echoes.some((e) => e.who === oldKey.id.pubHex), "old key stays faded in echoes after renewal");

  // The daily pace is each side's own number, and the other side sees it
  clockOffsetMs += 40 * 86_400_000;
  const gNewAfter40 = (await g1Restarted.call("bond.view")).bonds.find((x) => x.pub === newKey.id.pubHex);
  ok(gNewAfter40.pace === 40 * MICRO, `pace stays 40 TP later on (got ${gNewAfter40.pace})`);
  await newKey.call("bond.daily", { pub: g1Restarted.id.pubHex, pace: 7 * MICRO });
  await sleep(80);
  const gSet = (await g1Restarted.call("bond.view")).bonds.find((x) => x.pub === newKey.id.pubHex);
  ok(gSet.pace === 7 * MICRO, `their chosen pace reaches me (got ${gSet.pace})`);
  ok(!(await g1Restarted.call("bond.quote", { to: newKey.id.pubHex, amt: 8 * MICRO })).ok, "above their pace is refused");
  await newKey.call("bond.daily", { pub: g1Restarted.id.pubHex, pace: null });

  // Clean up renewal links
  g1Old.lk.drop(); g2Old.lk.drop(); nG1Lk2.drop(); nG2Lk.drop(); n2G2Lk.drop();

  // Clean up links
  cdLk2.drop();
  abLk3.drop();
  bcGrow.lk.drop();
  ceGrow.lk.drop();

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
