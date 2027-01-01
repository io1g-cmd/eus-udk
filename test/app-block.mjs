// node test/app-block.mjs — Full specification & attack suite for private one-person laws (contact/<me>/tag/x)
// and per-app blocking via LT.Gate.hears(k, appPath, pub).
// Covers:
// 1. Two real kernels + 3 apps (worldtalk, game, market) + ripe bond; block in one quiets ONLY that app both directions.
// 2. Trade (bond) pays both ways under BOTH per-app block and deliberate whole-machine cut (net.deny).
// 3. Second app block independent; unblock restores with zero residue in _denyDirect; shared tags untouched.
// 4. Namesake attack: ["hub","evil","worldtalk"] CANNOT block, unblock, or list blocks for ["hub","worldtalk"].
// 5. Privacy leak check: friend & stranger CANNOT read, list, or infer who is blocked via contact/<me>/tag,
//    Port offers (policyFor), wire pull / ledger.childrenOf, or error texts.
// 6. Existing one-person exception in legacy contact/<me>/tag moves once to tag/x and keeps exact same effect.
// 7. Legacy whole-machine state.blocked migrates once to tag/x on read, clearing _denyDirect.
// 8. Two offline own devices toggling different switches both survive after bidirectional sync (no LWW loss!).
// 9. Restart preserves per-app blocks and whole-machine cut.
// 10. Scale: 10,000 exceptions keep cold index rebuild and O(1) hears() fast.
// 11. Real Chromium ConSense person page: pressing the deeper whole-machine cut switch calls net.deny/net.allow.
import { readFileSync } from "fs";
import { createServer } from "http";
import { performance } from "perf_hooks";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { chromium } from "../tools/node_modules/playwright/index.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};

const CORE_FILES = [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "sys/lang.js",
  "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js",
  "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js",
  "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/activity.js", "core/pkg.js",
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js",
  "core/media.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "core/action.js", "core/social.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const U = LT.U;
const B = LT.Bond;

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000, step = 15) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(step); }
  return !!(await fn());
};

async function bootNode(name, ansOpt, coreOpt) {
  const ans = ansOpt || [name + "-1", name + "-2", name + "-3"];
  const id = await LT.deriveIdentity(ans, name + "@x");
  const k = await LT.Kernel.boot(id, coreOpt);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async (pub) => (k.p2p && k.p2p.byPub.get(String(pub || "").toLowerCase())) || null;
  k._bondConfirmWord = async () => true;
  await k.call("bond.word", { sign: true }).catch(() => {});
  const notices = [];
  k._testNotices = notices;
  k.svc("notify", {
    push: (n) => { notices.push(n); return (n && n.id) || "n-" + notices.length; },
    readThread: () => 0,
  }, {
    push: { hint: "push notice", sig: "<json>" },
    readThread: { hint: "read thread", sig: "<thread>" },
  });
  return k;
}

function wire(a, b) {
  const sendTo = (target, backPeer, h, p) => {
    const pub = backPeer.pub;
    if (target.p2p && target.p2p._denyDirect && target.p2p._denyDirect.has(pub)) {
      if (!String((h && h.t) || "").startsWith("bond.")) return true;
    }
    setTimeout(() => { target.frames.dispatch(backPeer, h, p || new Uint8Array(0)); }, 2);
    return true;
  };
  const bAtA = { pub: b.id.pubHex, sid: b.id.pubHex.slice(0, 8), traceid: b.id.traceid, authed: true, send: (h, p) => sendTo(b, aAtB, h, p) };
  const aAtB = { pub: a.id.pubHex, sid: a.id.pubHex.slice(0, 8), traceid: a.id.traceid, authed: true, send: (h, p) => sendTo(a, bAtA, h, p) };
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  a.emit("peer", bAtA);
  b.emit("peer", aAtB);
  return () => { a.p2p.byPub.delete(b.id.pubHex); b.p2p.byPub.delete(a.id.pubHex); };
}

async function seedBond(kA, kB, days = 50) {
  const idA = kA.id, idB = kB.id;
  const [a, b] = idA.pubHex < idB.pubHex ? [idA, idB] : [idB, idA];
  const now = Date.now(), DAY = 86400000;
  const edge = U.hex(await U.sha256(U.utf8("eus-bond-edge/1\n" + a.pubHex + "\n" + b.pubHex))).slice(0, 32);
  const gCore = { v: 1, edge, a: a.pubHex, b: b.pubHex, day: B.utcDay(now - days * DAY), ts: now - days * DAY };
  const gPay = B.genesisPayload(gCore);
  const genesis = Object.assign({}, gCore, { sigA: U.hex(await a.sign(gPay)), sigB: U.hex(await b.sign(gPay)) });
  const bCore = { v: 1, edge, n: days, net: 0, day: B.utcDay(now - DAY), cut: {} };
  const bPay = B.basePayload(bCore);
  const base = Object.assign({}, bCore, { sigA: U.hex(await a.sign(bPay)), sigB: U.hex(await b.sign(bPay)) });
  const mkRec = (other) => ({
    genesis, tid: other.id.traceid, name: other.id.traceid.split("@")[0],
    base, lanes: {}, hist: {}, myCap: B.DEFAULT_CAP_N, theirCap: B.DEFAULT_CAP_N,
    myPace: null, theirPace: null, paused: false, faded: false,
    moved: false, movedTo: "", movedAt: 0, movedFromDay: 0,
    echo: "", gridDay: B.utcDay(now), gridBits: "1".repeat(B.RIPE),
    paceDay: B.utcDay(now), dayStartNetMe: 0, folded: [],
  });
  for (const [selfK, otherK] of [[kA, kB], [kB, kA]]) {
    const bs = B._state(selfK);
    bs.edges.set(otherK.id.pubHex, mkRec(otherK));
    bs.byEdgeId.set(edge, otherK.id.pubHex);
    bs.ownWord = { ok: true, hash: "0".repeat(64) };
    if (selfK.trust) selfK.trust.invalidateTagIndex();
  }
}

async function allowAppAllCaps(k, app) {
  await LT.Gate.setPolicy(k, app.path, {
    read: "allow", write: "allow", net: "allow", ties: "allow", mic: "allow", local: "allow",
    reach: ["*"],
  });
}

function subAppFrames(k, app, sink) {
  return k.frames.on(app.name, (peer, h, payload) => {
    const pub = (peer && peer.pub) || "";
    if (pub && LT.Gate && typeof LT.Gate.hears === "function" && !LT.Gate.hears(k, app.path, pub)) return;
    sink.push({ from: pub, h, payload });
  });
}

// ============================================================================================
// SETUP: Two real kernels (Alice & Bob) + friend Carol + stranger Dave + 3 apps + namesake evil!
// ============================================================================================
const alice = await bootNode("ab-alice");
const bob = await bootNode("ab-bob");
const carol = await bootNode("ab-carol");
const dave = await bootNode("ab-dave");
const A = alice.id.pubHex, AT = alice.id.traceid;
const B_PUB = bob.id.pubHex, BT = bob.id.traceid;
const C_PUB = carol.id.pubHex, CT = carol.id.traceid;
const D_PUB = dave.id.pubHex;
const unwire = wire(alice, bob);

await seedBond(alice, bob, 50);
await alice.call("people.link", [BT, B_PUB, "friend"]);
await alice.call("people.link", [BT, B_PUB, "chat"]);
await alice.call("people.link", [CT, C_PUB, "friend"]);
await bob.call("people.link", [AT, A, "friend"]);
await bob.call("people.link", [AT, A, "chat"]);
await carol.call("people.link", [AT, A, "friend"]);
await alice.call("social.ensureLaws", { pub: B_PUB, tid: BT });
await bob.call("social.ensureLaws", { pub: A, tid: AT });

const APP_CHAT     = { path: ["hub", "worldtalk"],         name: "worldtalk", key: "hub/worldtalk" };
const APP_GAME     = { path: ["hub", "game"],              name: "game",      key: "hub/game" };
const APP_MARKET   = { path: ["hub", "market"],            name: "market",    key: "hub/market" };
const APP_NAMESAKE = { path: ["hub", "evil", "worldtalk"], name: "worldtalk", key: "hub/evil/worldtalk" };

for (const app of [APP_CHAT, APP_GAME, APP_MARKET, APP_NAMESAKE]) {
  await allowAppAllCaps(alice, app);
  await allowAppAllCaps(bob, app);
}

const rxChat = [], rxGame = [], rxMarket = [];
const bobRxChat = [], bobRxGame = [], bobRxMarket = [];
const offs = [
  subAppFrames(alice, APP_CHAT, rxChat),
  subAppFrames(alice, APP_GAME, rxGame),
  subAppFrames(alice, APP_MARKET, rxMarket),
  subAppFrames(bob, APP_CHAT, bobRxChat),
  subAppFrames(bob, APP_GAME, bobRxGame),
  subAppFrames(bob, APP_MARKET, bobRxMarket),
];

// ---- 0. PRIVACY LEAK REPRODUCTION & FIX: legacy one-person exception in contact/<me>/tag ----
{
  const leakNode = await bootNode("ab-leak");
  const leakFriend = await bootNode("ab-leak-fr");
  await leakNode.call("people.link", [leakFriend.id.traceid, leakFriend.id.pubHex, "friend"]);
  // Seed an OLD-STYLE one-person exception directly into base contact/<me>/tag (as old Relation panel did!)
  const privPhotos = [...leakNode.trust.activityHome(), "photos"];
  const rawBase = await leakNode.db.resolveJSON(leakNode.trust.policyPath());
  rawBase[privPhotos.join("\n")] = ["E:3600:D:O:p:" + B_PUB];
  rawBase["hub\nworldtalk"] = ["X:0:D:O:p:" + B_PUB];
  await leakNode.db.writeJSON(leakNode.trust.policyPath(), rawBase);
  leakNode.trust.invalidatePolicy();

  // Next read on own device moves legacy base one-person exceptions to private tag/x and strips them from base!
  await leakNode.trust._localTrustIndex();
  const baseAfter = await leakNode.db.resolveJSON(leakNode.trust.policyPath());
  const baseText = JSON.stringify(baseAfter || {});
  ok(!baseText.includes(B_PUB),
    "Privacy: legacy one-person exceptions move out of published contact/<me>/tag (friend cannot read them)");
  // And the moved exception keeps the EXACT same effect!
  const photoAccBob = await leakNode.trust.accessAt(privPhotos, B_PUB, { dir: "sup" });
  const photoAccFr = await leakNode.trust.accessAt(privPhotos, leakFriend.id.pubHex, { dir: "sup" });
  ok(photoAccBob.ok && !photoAccFr.ok && !LT.Gate.hears(leakNode, ["hub", "worldtalk"], B_PUB),
    "Migrated one-person exceptions keep exact same effect (activity/photos allows Bob only; hub/worldtalk blocks Bob)");
}

// ---- 1. Baseline: all 3 apps hear each other in BOTH directions! ----
ok(await LT.Gate.exec(bob, APP_CHAT, "peer.send", [A, { t: "worldtalk.ping", n: 1 }, null, { live: true }]), "baseline: Bob->Alice chat frame sent");
ok(await LT.Gate.exec(bob, APP_GAME, "peer.send", [A, { t: "game.move", x: 1 }, null, { live: true }]), "baseline: Bob->Alice game frame sent");
ok(await LT.Gate.exec(bob, APP_MARKET, "peer.send", [A, { t: "market.bid", v: 10 }, null, { live: true }]), "baseline: Bob->Alice market frame sent");
ok(await until(() => rxChat.length === 1 && rxGame.length === 1 && rxMarket.length === 1),
  "baseline: Alice hears Bob in all 3 apps (chat, game, market)");

await bob.call("social.send", { to: { pub: A, tid: AT }, text: "hi before block" });
const bobDmPath = ["profile", BT, B_PUB, "to", AT, A];
ok(await until(async () => (await LT.Gate.exec(alice, APP_CHAT, "feed", [bobDmPath])).some((m) => m.text === "hi before block")),
  "baseline: Alice's chat feed receives Bob's DM");

// ---- 2. Block Bob in WorldTalk -> ONLY hub/worldtalk (+ shared DM path) goes quiet! ----
const carolPolBefore = JSON.stringify(await alice.trust.policyFor(C_PUB));
const davePolBefore = JSON.stringify(await alice.trust.policyFor(D_PUB));
const blkRes = await LT.Gate.exec(alice, APP_CHAT, "call", ["social.block", { pub: B_PUB, tid: BT, on: true, revokeTags: true }]);
ok(blkRes && blkRes.ok && blkRes.blocked === true && blkRes.path === "hub/worldtalk",
  "WorldTalk social.block stores per-app block keyed by full path 'hub/worldtalk'");
ok(!LT.Gate.hears(alice, APP_CHAT.path, B_PUB) && LT.Gate.hears(alice, APP_GAME.path, B_PUB) && LT.Gate.hears(alice, APP_MARKET.path, B_PUB),
  "LT.Gate.hears reports false for hub/worldtalk and true for hub/game and hub/market");

// Shared tags & net.denied MUST NOT be touched!
const tagsAfterChatBlock = await alice.call("people.tagsOf", B_PUB);
const deniedAfterChatBlock = await alice.call("net.denied");
ok(tagsAfterChatBlock.includes("friend") && tagsAfterChatBlock.includes("chat"),
  "blocking in WorldTalk leaves shared tags (friend, chat) completely untouched");
ok(!deniedAfterChatBlock.includes(B_PUB),
  "blocking in WorldTalk does NOT add Bob to net.denied (_denyDirect)");

// Incoming: chat frames dropped, game & market frames STILL arrive!
rxChat.length = 0; rxGame.length = 0; rxMarket.length = 0;
await LT.Gate.exec(bob, APP_CHAT, "peer.send", [A, { t: "worldtalk.ping", n: 2 }, null, { live: true }]);
await LT.Gate.exec(bob, APP_GAME, "peer.send", [A, { t: "game.move", x: 2 }, null, { live: true }]);
await LT.Gate.exec(bob, APP_MARKET, "peer.send", [A, { t: "market.bid", v: 20 }, null, { live: true }]);
ok(await until(() => rxGame.length === 1 && rxMarket.length === 1),
  "after WorldTalk block: game & market STILL receive Bob's frames");
await sleep(40);
ok(rxChat.length === 0, "after WorldTalk block: chat receives 0 frames from Bob");

// Outgoing: Alice's chat CANNOT send frames, social.send, or post to Bob; game & market CAN!
bobRxChat.length = 0; bobRxGame.length = 0; bobRxMarket.length = 0;
const chatSendBlocked = await LT.Gate.exec(alice, APP_CHAT, "peer.send", [B_PUB, { t: "worldtalk.ping", n: 3 }, null, { live: true }]);
const gameSendOk = await LT.Gate.exec(alice, APP_GAME, "peer.send", [B_PUB, { t: "game.move", x: 3 }, null, { live: true }]);
const mktSendOk = await LT.Gate.exec(alice, APP_MARKET, "peer.send", [B_PUB, { t: "market.bid", v: 30 }, null, { live: true }]);
let socialSendErr = "";
try { await LT.Gate.exec(alice, APP_CHAT, "call", ["social.send", { to: { pub: B_PUB, tid: BT }, text: "should fail" }]); }
catch (e) { socialSendErr = String((e && e.message) || e); }
ok(chatSendBlocked === false && !!socialSendErr && !socialSendErr.includes(B_PUB) && gameSendOk === true && mktSendOk === true,
  "after WorldTalk block: chat outbound blocked (error text leaks no pub); game & market outbound still work");
ok(await until(() => bobRxGame.length === 1 && bobRxMarket.length === 1) && bobRxChat.length === 0,
  "after WorldTalk block: Bob receives Alice's game & market frames, 0 chat frames");

// Feed & Notices & Calls in chat are blocked; other apps' notices & calls still work!
const chatFeedWhileBlocked = await LT.Gate.exec(alice, APP_CHAT, "feed", [bobDmPath]);
ok(chatFeedWhileBlocked.length === 0, "after WorldTalk block: chat feed hides blocked peer's thread");

alice._testNotices.length = 0;
await LT.Gate.exec(alice, APP_CHAT, "call", ["notify.push", { id: "n-chat", app: "worldtalk", from: B_PUB, title: "Bob", body: "hi" }]);
await LT.Gate.exec(alice, APP_GAME, "call", ["notify.push", { id: "n-game", app: "game", from: B_PUB, title: "Bob", body: "your turn" }]);
ok(!alice._testNotices.some((n) => n.id === "n-chat") && alice._testNotices.some((n) => n.id === "n-game"),
  "after WorldTalk block: chat notices from Bob dropped; game notices from Bob still delivered");

const rings = [];
const offMedia = alice.on("media", (ev) => { if (ev && ev.t === "ring") rings.push(ev); });
alice.frames.dispatch(alice.p2p.byPub.get(B_PUB), { t: "av.ring", room: "1111222233334444", app: "worldtalk", appPath: ["hub", "worldtalk"], video: false, peers: [{ pub: B_PUB, tid: BT }] }, new Uint8Array(0));
alice.frames.dispatch(alice.p2p.byPub.get(B_PUB), { t: "av.ring", room: "aaaa222233334444", app: "game", appPath: ["hub", "game"], video: false, peers: [{ pub: B_PUB, tid: BT }] }, new Uint8Array(0));
await sleep(30);
offMedia();
ok(!rings.some((r) => r.room === "1111222233334444") && rings.some((r) => r.room === "aaaa222233334444"),
  "after WorldTalk block: incoming WorldTalk call ignored; game call still rings");

// Chat's shared DM path is cut for Bob in trust!
const dmAcc = await alice.trust.accessAt(await alice.trust.chatRoot(B_PUB, BT), B_PUB, { dir: "sup" });
ok(!dmAcc.ok, "WorldTalk block cuts shared DM path for Bob");

// ---- 3. PRIVACY AGAINST FRIEND (Carol) & STRANGER (Dave) across ALL surfaces! ----
{
  const rawBaseDoc = await alice.db.resolveJSON(alice.trust.policyPath());
  // Base doc has ONLY circle laws + dyad conversation laws — NEVER X cuts or hub/worldtalk exception!
  ok(!JSON.stringify(rawBaseDoc["hub\nworldtalk"] || "").includes(B_PUB) && !JSON.stringify(rawBaseDoc).includes("X:0:"),
    "Privacy: contact/<me>/tag contains ZERO X cuts or hub/worldtalk exceptions");
  const carolPol = await alice.trust.policyFor(C_PUB);
  const davePol = await alice.trust.policyFor(D_PUB);
  ok(JSON.stringify(carolPol) === carolPolBefore && !carolPol.paths.some((p) => p.path === "hub\nworldtalk"),
    "Privacy: friend Carol's Port policyFor offer is byte-for-byte unchanged (zero hint that Bob or hub/worldtalk is blocked)");
  ok(JSON.stringify(davePol) === davePolBefore && !davePol.paths.some((p) => p.path === "hub\nworldtalk"),
    "Privacy: stranger Dave's Port policyFor offer is byte-for-byte unchanged (zero hint that Bob or hub/worldtalk is blocked)");
  const xRoot = [...alice.trust.policyPath(), "x"];
  const xChild = [...xRoot, encodeURIComponent("hub\nworldtalk"), B_PUB];
  const carolXRoot = await alice.trust.accessAt(xRoot, C_PUB, { dir: "sup", jobRoot: "contact" });
  const carolXLeaf = await alice.trust.accessAt(xChild, C_PUB, { dir: "sup", jobRoot: "contact" });
  const daveXLeaf = await alice.trust.accessAt(xChild, D_PUB, { dir: "sup", jobRoot: "contact" });
  ok(!carolXRoot.ok && !carolXLeaf.ok && !daveXLeaf.ok,
    "Privacy: contact/<me>/tag/x is cut for both friend Carol and stranger Dave in accessAt");
  // Wire check: no claim under contact/<me>/tag/x passes _serveClaimOk / auditClaim for friend Carol!
  let leakedClaims = 0;
  await alice.ledger.each(xRoot, async (c) => {
    const aud = await alice.trust.auditClaim(c, C_PUB, { dir: "sup", jobRoot: "contact", peerMode: "E" });
    if (aud && aud.ok) leakedClaims++;
  });
  ok(leakedClaims === 0, "Privacy: wire sync (auditClaim) ships 0 tag/x claims or children to friend Carol");
}

// ---- 4. Trade (bond) pays BOTH ways while blocked in chat! ----
const payAB1 = await alice.call("bond.send", { to: B_PUB, amt: 1000, memo: "a-to-b-chat-blk" });
const payBA1 = await bob.call("bond.send", { to: A, amt: 400, memo: "b-to-a-chat-blk" });
ok(payAB1 && payAB1.ok && payBA1 && payBA1.ok, "trade (bond.send) succeeds BOTH ways while Bob is blocked in WorldTalk");

// ---- 5. NAMESAKE ATTACK: ["hub","evil","worldtalk"] CANNOT block, unblock, or list ["hub","worldtalk"]! ----
{
  // 5a. Namesake calling social.blocked() MUST NOT see Bob (blocked in real hub/worldtalk)!
  const evilList = await LT.Gate.exec(alice, APP_NAMESAKE, "call", ["social.blocked", {}]);
  ok(evilList && Array.isArray(evilList.pubs) && evilList.pubs.length === 0,
    "Attack (namesake list): hub/evil/worldtalk sees 0 blocked pubs, cannot read real hub/worldtalk's blocks");

  // 5b. Namesake calling social.block({ pub: B, on: false }) MUST NOT unblock real hub/worldtalk or DM path!
  await LT.Gate.exec(alice, APP_NAMESAKE, "call", ["social.block", { pub: B_PUB, on: false }]);
  const dmStillCut = await alice.trust.accessAt(await alice.trust.chatRoot(B_PUB, BT), B_PUB, { dir: "sup" });
  ok(!LT.Gate.hears(alice, APP_CHAT.path, B_PUB) && !dmStillCut.ok,
    "Attack (namesake unblock): hub/evil/worldtalk CANNOT unblock Bob in real hub/worldtalk or shared DM");

  // 5c. Namesake calling social.block({ pub: C, on: true }) blocks ONLY hub/evil/worldtalk, NEVER real hub/worldtalk!
  await LT.Gate.exec(alice, APP_NAMESAKE, "call", ["social.block", { pub: C_PUB, on: true }]);
  ok(!LT.Gate.hears(alice, APP_NAMESAKE.path, C_PUB) && LT.Gate.hears(alice, APP_CHAT.path, C_PUB),
    "Attack (namesake block): hub/evil/worldtalk blocking Carol leaves real hub/worldtalk untouched");

  // 5d. Namesake passing explicit app: ["hub","worldtalk"] or spoofed _by MUST throw PermissionDenied!
  let refBlk = false, refUnblk = false, refList = false, refSpoof = false;
  try { await LT.Gate.exec(alice, APP_NAMESAKE, "call", ["social.block", { pub: C_PUB, app: ["hub", "worldtalk"], on: true }]); }
  catch (e) { refBlk = e && e.name === "PermissionDenied"; }
  try { await LT.Gate.exec(alice, APP_NAMESAKE, "call", ["social.block", { pub: B_PUB, app: "hub/worldtalk", on: false }]); }
  catch (e) { refUnblk = e && e.name === "PermissionDenied"; }
  try { await LT.Gate.exec(alice, APP_NAMESAKE, "call", ["social.blocked", { app: ["hub", "worldtalk"] }]); }
  catch (e) { refList = e && e.name === "PermissionDenied"; }
  try { await LT.Gate.exec(alice, APP_NAMESAKE, "call", ["social.block", { pub: B_PUB, app: ["hub", "worldtalk"], _by: ["hub", "consense"], on: false }]); }
  catch (e) { refSpoof = e && e.name === "PermissionDenied"; }
  ok(refBlk && refUnblk && refList && refSpoof,
    "Attack (cross-app explicit/spoofed _by): hostile app refused on block, unblock, list, and spoofed _by");
}

// ---- 6. Second app (game) block is independent + unblock restores cleanly with 0 _denyDirect residue! ----
const gameBlk = await LT.Gate.exec(alice, APP_GAME, "call", ["social.block", { pub: B_PUB, on: true }]);
ok(gameBlk && gameBlk.ok && gameBlk.path === "hub/game", "new app ('hub/game') gets per-app block for free via _by");

rxGame.length = 0; rxMarket.length = 0;
await LT.Gate.exec(bob, APP_GAME, "peer.send", [A, { t: "game.move", x: 9 }, null, { live: true }]);
await LT.Gate.exec(bob, APP_MARKET, "peer.send", [A, { t: "market.bid", v: 90 }, null, { live: true }]);
ok(await until(() => rxMarket.length === 1) && rxGame.length === 0,
  "second app block (game) is independent: game goes quiet, market STILL hears Bob");

await LT.Gate.exec(alice, APP_CHAT, "call", ["social.block", { pub: B_PUB, on: false }]);
rxChat.length = 0; rxGame.length = 0;
await LT.Gate.exec(bob, APP_CHAT, "peer.send", [A, { t: "worldtalk.ping", n: 4 }, null, { live: true }]);
await LT.Gate.exec(bob, APP_GAME, "peer.send", [A, { t: "game.move", x: 10 }, null, { live: true }]);
ok(await until(() => rxChat.length === 1) && rxGame.length === 0,
  "unblocking chat restores chat immediately while game stays blocked");

await LT.Gate.exec(alice, APP_GAME, "call", ["social.block", { pub: B_PUB, on: false }]);
rxGame.length = 0;
await LT.Gate.exec(bob, APP_GAME, "peer.send", [A, { t: "game.move", x: 11 }, null, { live: true }]);
const deniedAfterUnblock = await alice.call("net.denied");
ok(await until(() => rxGame.length === 1) && deniedAfterUnblock.length === 0,
  "unblocking game restores game frames with zero residue in _denyDirect");

// ---- 7. Deliberate whole-machine cut (net.deny): stops ALL 3 apps while trade (bond) STILL pays BOTH ways! ----
await alice.call("net.deny", [B_PUB]);
rxChat.length = 0; rxGame.length = 0; rxMarket.length = 0;
await LT.Gate.exec(bob, APP_CHAT, "peer.send", [A, { t: "worldtalk.ping", n: 5 }, null, { live: true }]);
await LT.Gate.exec(bob, APP_GAME, "peer.send", [A, { t: "game.move", x: 12 }, null, { live: true }]);
await LT.Gate.exec(bob, APP_MARKET, "peer.send", [A, { t: "market.bid", v: 99 }, null, { live: true }]);
await sleep(40);
const payAB2 = await alice.call("bond.send", { to: B_PUB, amt: 500, memo: "a-to-b-whole-cut" });
const payBA2 = await bob.call("bond.send", { to: A, amt: 250, memo: "b-to-a-whole-cut" });
ok(rxChat.length === 0 && rxGame.length === 0 && rxMarket.length === 0 && payAB2.ok && payBA2.ok,
  "whole-machine net.deny stops all 3 apps while trade (bond) STILL pays both ways");
await alice.call("net.allow", [B_PUB]);

// ---- 8. Migration (legacy state.blocked + _denyDirect) + Restart persistence! ----
{
  const migAns = ["mig-a", "mig-b", "Mig#9"];
  const migId = await LT.deriveIdentity(migAns, "ab-mig@x");
  const core1 = await LT.openCore(migId);
  const mig1 = await bootNode("ab-mig", migAns, core1);
  await mig1.db.writeJSON(mig1.appStatePath("worldtalk"), {
    blocked: { [B_PUB]: { tid: BT, ts: Date.now() - 1000 } },
  });
  await mig1.call("net.deny", [B_PUB]);
  ok((await mig1.call("net.denied")).includes(B_PUB), "migration setup: Bob in legacy state.blocked and _denyDirect");

  const core2 = LT.refreshCore({ ledger: core1.ledger, blobs: core1.blobs, local: core1.local }, migId);
  const mig2 = await bootNode("ab-mig", migAns, core2);
  const stMig = await mig2.call("social.state");
  const deniedMig = await mig2.call("net.denied");
  ok(!stMig.blocked[B_PUB] && !LT.Gate.hears(mig2, ["hub", "worldtalk"], B_PUB)
    && LT.Gate.hears(mig2, ["hub", "game"], B_PUB) && !deniedMig.includes(B_PUB),
    "one-time migration moves legacy state.blocked -> tag/x on hub/worldtalk, frees other apps, clears _denyDirect");

  // Add second app block ('hub/market'), restart AGAIN -> BOTH survive restart!
  await mig2.call("social.block", { pub: B_PUB, app: ["hub", "market"], on: true });
  const core3 = LT.refreshCore({ ledger: core1.ledger, blobs: core1.blobs, local: core1.local }, migId);
  const mig3 = await bootNode("ab-mig", migAns, core3);
  ok(!LT.Gate.hears(mig3, ["hub", "worldtalk"], B_PUB) && !LT.Gate.hears(mig3, ["hub", "market"], B_PUB) && LT.Gate.hears(mig3, ["hub", "game"], B_PUB),
    "restart preserves per-app blocks ('hub/worldtalk' & 'hub/market' blocked, 'hub/game' open)");
}

// ---- 9. TWO OFFLINE OWN DEVICES changing DIFFERENT switches -> BOTH survive bidirectional sync! ----
{
  const devAns = ["off2-a", "off2-b", "Off2#9"];
  const dev1 = await bootNode("ab-off2", devAns);
  const dev2 = await bootNode("ab-off2", devAns);
  // While 100% OFFLINE from each other:
  // Device 1 blocks Bob in hub/game; Device 2 blocks Carol in hub/game AND Bob in hub/market!
  await dev1.call("social.block", { pub: B_PUB, app: ["hub", "game"], on: true });
  await sleep(10);
  await dev2.call("social.block", { pub: C_PUB, app: ["hub", "game"], on: true });
  await dev2.call("social.block", { pub: B_PUB, app: ["hub", "market"], on: true });

  // Sync all contact/<me>/tag/x claims bidirectionally between dev1 and dev2!
  const syncX = async (from, to) => {
    const xRoot = [...from.trust.policyPath(), "x"];
    const list = [];
    await from.ledger.each(xRoot, (c) => list.push(c));
    for (const c of list) {
      if (c.hash) { const b = await from.blobs.get(c.hash); if (b) await to.blobs.put(b); }
      await to.ledger.merge(c);
    }
    await to.trust._localTrustIndex();
  };
  await syncX(dev1, dev2);
  await syncX(dev2, dev1);

  ok(!LT.Gate.hears(dev1, ["hub", "game"], B_PUB) && !LT.Gate.hears(dev1, ["hub", "game"], C_PUB) && !LT.Gate.hears(dev1, ["hub", "market"], B_PUB)
    && !LT.Gate.hears(dev2, ["hub", "game"], B_PUB) && !LT.Gate.hears(dev2, ["hub", "game"], C_PUB) && !LT.Gate.hears(dev2, ["hub", "market"], B_PUB)
    && LT.Gate.hears(dev1, ["hub", "worldtalk"], B_PUB) && LT.Gate.hears(dev2, ["hub", "worldtalk"], B_PUB),
    "two offline devices changing different switches BOTH survive sync on both devices (zero LWW loss)");
}

// ---- 10. SCALE: 10,000 exceptions keep cold index rebuild and O(1) hears() fast! ----
{
  const scaleK = await bootNode("ab-scale10k");
  const N = 10000;
  const xRoot = [...scaleK.trust.policyPath(), "x"];
  const encApp = encodeURIComponent("hub\ngame");
  const sharedBlob = await scaleK.blobs.putJSON({ m: "X:0:D:O" });
  const nowTs = Date.now();
  const pairs = [];
  for (let i = 0; i < N; i++) {
    const pub = i.toString(16).padStart(64, "0");
    const pk = [...xRoot, encApp, pub].join("\n") + "\n\u0001" + scaleK.id.pubHex;
    pairs.push([pk, { hash: sharedBlob, meta: "", ts: nowTs, sig: "00".repeat(64) }]);
  }
  await scaleK.ledger.tree.setMany(pairs);
  scaleK.trust.invalidatePolicy();

  const t0 = performance.now();
  await scaleK.trust._localTrustIndex();
  const rebuildMs = performance.now() - t0;

  const t1 = performance.now();
  let blockedHits = 0;
  for (let i = 0; i < 1000; i++) {
    const pub = (i * 9).toString(16).padStart(64, "0");
    if (!LT.Gate.hears(scaleK, ["hub", "game"], pub)) blockedHits++;
  }
  const lookup1000Ms = performance.now() - t1;

  const t2 = performance.now();
  await scaleK.trust.setPersonLaw(["hub", "game"], B_PUB, "X:0:D:O");
  const addOneMs = performance.now() - t2;

  console.log("SCALE_10K_EXCEPTIONS:", JSON.stringify({
    n: N,
    rebuildMs: +rebuildMs.toFixed(1),
    lookup1000Ms: +lookup1000Ms.toFixed(2),
    addOneMs: +addOneMs.toFixed(2),
  }));
  ok(blockedHits === 1000 && !LT.Gate.hears(scaleK, ["hub", "game"], B_PUB) && rebuildMs < 1500 && lookup1000Ms < 20 && addOneMs < 50,
    `10,000 exceptions scale cleanly (rebuild=${rebuildMs.toFixed(1)}ms, 1000 hears()=${lookup1000Ms.toFixed(2)}ms, add1=${addOneMs.toFixed(2)}ms)`);
}

// ---- 11. REAL CHROMIUM: ConSense person page deeper whole-machine cut switch ----
{
  const srv = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><head><meta charset='utf-8'><title>ConSense Person</title></head><body><div id='app' style='height:100vh'></div></body></html>");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch();
  const pageErrors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 800 }, locale: "en-US" });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${srv.address().port}/`);
    const peopleSrc = readFileSync(join(root, "hub/consense/people.js"), "utf8");
    const themeSrc = readFileSync(join(root, "sys/theme.js"), "utf8");
    const langSrc = readFileSync(join(root, "sys/lang.js"), "utf8");
    await page.evaluate(async ({ peopleSrc, themeSrc, langSrc, B_PUB, BT }) => {
      window.LT = {
        apps: new Map(),
        registerApp(name, fn) { this.apps.set(name, fn); },
        ui: { lang: "en" },
      };
      (0, eval)(themeSrc);
      (0, eval)(langSrc);
      if (LT.Theme && LT.Theme.install) LT.Theme.install();
      (0, eval)(peopleSrc);

      const denied = new Set();
      window.__denied = denied;
      const peerRow = { key: B_PUB, kind: "dm", pub: B_PUB, tid: BT, name: "Bob", tags: ["friend"], unread: 0, pinned: false, muted: false, last: null };
      const kernel = {
        id: { pubHex: "a".repeat(64), traceid: "alice@x" },
        on: () => () => {},
        call: async (ref, arg) => {
          if (ref === "bond.view") return { bonds: [], flows: [], echoes: [], series: [], free: 0, now: Date.now() };
          if (ref === "net.deny") { for (const x of (Array.isArray(arg) ? arg : [arg])) denied.add(x); return { denyDirect: [...denied] }; }
          if (ref === "net.allow") { for (const x of (Array.isArray(arg) ? arg : [arg])) denied.delete(x); return { denyDirect: [...denied] }; }
          if (ref === "net.denied") return [...denied];
          return null;
        },
      };
      const link = {
        on: () => () => {},
        people: async () => [peerRow],
        tags: async () => [{ tag: "friend", label: "Friend", n: 1 }],
        social: async () => ({ name: "Bob", about: "" }),
        thread: async () => ({ msgs: [] }),
        actions: async () => [],
        relation: async (pub) => ({
          apps: [
            { id: "hub/worldtalk", label: "Messages", on: true },
            { id: "hub/topic", label: "Round table", on: true },
            { id: "hub/market", label: "Market", on: true },
          ],
          machineCut: denied.has(pub),
          vouchers: [],
          of: 0,
        }),
        setApp: async () => {},
        setMachineCut: async (pub, on) => kernel.call(on ? "net.deny" : "net.allow", [pub]),
        flag: async () => {},
        read: async () => {},
      };
      const appMod = LT.apps.get("consense/people")(kernel, LT, null);
      const ctxUi = {
        esc: (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
        zh: (en) => en,
        ic: () => "",
        tx: (s) => s,
        tag: (s) => s,
        wide: () => true,
        hold: () => {},
        fail: (e) => { throw e; },
        load: async () => ({ mod: { card: () => ({ set() {}, close() {} }) } }),
        sheet: () => ({ el: document.createElement("div") }),
        state: { pick: B_PUB },
        deep: () => {},
        profile: [],
        kit: { fmt: (n) => String(n), ago: () => "", face: () => "", tug: () => "", IN: "#2a7", OUT: "#c44" },
        link,
      };
      await appMod.render(document.getElementById("app"), ctxUi);
    }, { peopleSrc, themeSrc, langSrc, B_PUB, BT });

    await page.waitForSelector('details summary', { timeout: 5000 });
    const summaryText = await page.locator("details summary").textContent();
    await page.click("details summary");
    await page.waitForSelector('input[data-s="machine:cut"]', { timeout: 5000 });
    const noteText = await page.locator("details p").textContent();
    await page.click('input[data-s="machine:cut"]');
    await page.waitForTimeout(100);
    const deniedOn = await page.evaluate(() => [...window.__denied]);
    await page.click('input[data-s="machine:cut"]');
    await page.waitForTimeout(100);
    const deniedOff = await page.evaluate(() => [...window.__denied]);
    ok(!!summaryText && /bond|trade/i.test(noteText || "") && deniedOn.includes(B_PUB) && deniedOff.length === 0 && pageErrors.length === 0,
      `Chromium ConSense person page: deeper whole-machine cut switch toggles net.deny/net.allow cleanly (errors=${pageErrors.length})`);
  } finally {
    await browser.close();
    srv.close();
  }
}

for (const f of offs) f();
unwire();
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
