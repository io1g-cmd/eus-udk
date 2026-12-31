// node test/cosign.mjs — tests for core/cosign.js (smallest general shared signing on core/rule.js)
// Covers: below min, wrong content, path replay, removed signer, rule change race, expiry,
// pre-approval cap across 2 devices, 1,000 waiting acts Merkle pile, hardware readable pile summary,
// app refusal, signer offline 1 week, vote refusal, two-parent child spend, and 2-of-3 maintainer pkg.publish!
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
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/cosign.js", "core/bond.js",
  "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/wallet.js",
  "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const U = LT.U;
const O = LT.Outer;
const CS = LT.Cosign;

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

async function bootNode(name, ansOpt) {
  const ans = ansOpt || [name + "-a", name + "-b", name + "-C#9"];
  const id = await LT.deriveIdentity(ans, name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

function wireCosignPeers(kA, kB) {
  const devA = (kA.config && kA.config.deviceId) || kA.id.pubHex.slice(0, 8);
  const devB = (kB.config && kB.config.deviceId) || kB.id.pubHex.slice(0, 8);
  const pAB = {
    pub: kB.id.pubHex, sid: devB, deviceId: devB, authed: true,
    send(h) { setTimeout(() => { if (kB.frames) kB.frames.dispatch(pBA, h, new Uint8Array(0)); }, 2); return true; },
  };
  const pBA = {
    pub: kA.id.pubHex, sid: devA, deviceId: devA, authed: true,
    send(h) { setTimeout(() => { if (kA.frames) kA.frames.dispatch(pAB, h, new Uint8Array(0)); }, 2); return true; },
  };
  kA.p2p.peers.set(devB, pAB); kB.p2p.peers.set(devA, pBA);
  if (kA.id.pubHex !== kB.id.pubHex) { kA.p2p.byPub.set(kB.id.pubHex, pAB); kB.p2p.byPub.set(kA.id.pubHex, pBA); }
  kA.emit("peer", pAB); kB.emit("peer", pBA);
  return { drop() { kA.p2p.peers.delete(devB); kB.p2p.peers.delete(devA); kA.p2p.byPub.delete(kB.id.pubHex); kB.p2p.byPub.delete(kA.id.pubHex); } };
}

const waitUntil = async (fn, ms = 3000, step = 15) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await U.sleep(step); }
  return !!(await fn());
};

const now = Date.now();
const DAY_MS = 86400000;

const pA = await bootNode("cs-parentA");
const pB = await bootNode("cs-parentB");
const m1 = await bootNode("cs-maint1");
const m2 = await bootNode("cs-maint2");
const m3 = await bootNode("cs-maint3");
const stranger = await bootNode("cs-stranger");

ok(typeof CS === "object" && typeof CS.verifyDone === "function", "LT.Cosign loaded on top of core/rule.js");
ok(typeof LT.Rule.validateCosignRule === "function", "core/rule.js exposes validateCosignRule");

// ============================================================================================
// 0. Off & invisible unless rule exists + REFUSE to be used as a vote (line vs core/round.js!)
// ============================================================================================
ok((await pA.call("cosign.waiting")).items.length === 0, "off and invisible when no cosign rule exists");
await throwsMatching(
  () => pA.call("cosign.rule", { path: ["topic", "town"], act: "vote.ballot", keys: [pA.id.pubHex, pB.id.pubHex], min: 2 }),
  /not_a_vote|round\.js/i,
  "cosign.rule refuses vote/ballot acts (core/round.js is for group votes)"
);
await throwsMatching(
  () => pA.call("cosign.start", { path: ["topic", "town"], act: "poll.pick", body: { choices: ["yes", "no"] } }),
  /not_a_vote|round\.js/i,
  "cosign.start refuses ballot/choices bodies"
);

// ============================================================================================
// 1. REAL USE 1: Two parents for a child's spending above a limit + below min / wrong content /
//    path replay / duplicates / order-independence / offline verification
// ============================================================================================
const spendPath = ["bond", "child-spend"];
const spendRuleRes = await pA.call("cosign.rule", {
  path: spendPath,
  act: "bond.pay",
  keys: [pA.id.pubHex, pB.id.pubHex],
  min: 2,
  expiryMs: 14 * DAY_MS,
  at: now,
});
ok(spendRuleRes.ok && spendRuleRes.rule.min === 2 && spendRuleRes.rule.seq === 1, "Parent A sets 2-of-2 spending rule");
await pB.call("cosign.rule", { importRule: spendRuleRes.rule, at: now });

// Start draft for 50,000 (above allowance): works locally as draft, below minimum -> NOT complete!
const d1 = await pA.call("cosign.start", {
  path: spendPath, act: "bond.pay",
  body: { to: "bike-shop", amount: 50000, memo: "bicycle" },
  amount: 50000,
  at: now,
});
ok(d1.ok && d1.status === "draft" && d1.got === 1 && d1.need === 2 && !d1.done, "local-first draft works immediately for author while waiting below minimum (1/2)");
ok(!(await CS.verifyDone({ v: "eus.cosign.done/1", ruleHash: spendRuleRes.rule.hash, path: spendPath, act: "bond.pay", digest: d1.draft.digest, body: d1.draft.body, nonce: d1.draft.nonce, sigs: d1.draft.sigs }, spendRuleRes.rule, { at: now })).ok,
  "Attack: below minimum (1 of 2) fails offline verifyDone");

// Parent B signs same draft -> completes into ONE compact offline-verifiable claim!
const sB = await pB.call("cosign.sign", { draft: d1.draft, at: now + 1000 });
ok(sB.ok && sB.status === "done" && sB.done && sB.got === 2, "Parent B signing completes compact claim (2/2)");
// Duplicate & replay of Parent B's signature does nothing (idempotent)
const sBDup = await pB.call("cosign.sign", { id: d1.draft.id, at: now + 1100 });
ok(sBDup.ok && sBDup.got === 2, "duplicate signature is idempotent");

// Offline verification by stranger (no server!)
const vOk = await CS.verifyDone(sB.done, spendRuleRes.rule, { at: now + 2000 });
ok(vOk.ok && vOk.validCount === 2, "anybody verifies compact completed claim offline");

// Attack: wrong content (tampered amount) fails verification!
const tamperedBody = Object.assign({}, sB.done, { body: Object.assign({}, sB.done.body, { amount: 999999 }) });
ok(!(await CS.verifyDone(tamperedBody, spendRuleRes.rule, { at: now + 2000 })).ok, "Attack: wrong content (tampered amount) rejected");

// Attack: replay on another path fails verification!
const otherPathRule = (await pA.call("cosign.rule", { path: ["bond", "other-account"], act: "bond.pay", keys: [pA.id.pubHex, pB.id.pubHex], min: 2, at: now })).rule;
const replayedPath = Object.assign({}, sB.done, { path: ["bond", "other-account"] });
ok(!(await CS.verifyDone(replayedPath, otherPathRule, { at: now + 2000 })).ok, "Attack: replay of completed claim on another path rejected");

// Order independence: Parent B signs first, Parent A signs second -> identical digest & valid claim!
const dOrd = await pB.call("cosign.start", { path: spendPath, act: "bond.pay", body: { to: "books", amount: 30000 }, amount: 30000, at: now + 3000 });
const dOrdA = await pA.call("cosign.sign", { draft: dOrd.draft, at: now + 3500 });
ok(dOrdA.ok && dOrdA.status === "done" && (await CS.verifyDone(dOrdA.done, spendRuleRes.rule, { at: now + 4000 })).ok,
  "signature arrival order does not matter (B then A completes cleanly)");

// ============================================================================================
// 2. EXPIRED REQUEST + KEY AGE
// ============================================================================================
const dExp = await pA.call("cosign.start", { path: spendPath, act: "bond.pay", body: { to: "toy", amount: 25000 }, amount: 25000, expiryMs: 60000, at: now });
await throwsMatching(
  () => pB.call("cosign.sign", { draft: dExp.draft, at: now + 120000 }),
  /expired/i,
  "Attack: expired unfinished request cannot be signed or completed"
);

// Helper: create a public seq=1 rule signed by EVERY key it names (no owner field, no realm authority!)
async function makePublicRule(signers, opts) {
  let r = await signers[0].call("cosign.rule", opts);
  for (let i = 1; i < signers.length; i++) {
    r = await signers[i].call("cosign.rule", { approveRule: r.rule, at: opts.at });
  }
  return r;
}

// ============================================================================================
// 3. REMOVED SIGNER + RULE CHANGE AUTHORITY + RULE CHANGE RACE
// ============================================================================================
const teamPath = ["hub", "teamapp"];
const rTeam1 = await makePublicRule([m1, m2, m3], {
  path: teamPath, act: "pkg.publish",
  keys: [m1.id.pubHex, m2.id.pubHex, m3.id.pubHex],
  min: 2,
  at: now,
});
ok(rTeam1.ok && !rTeam1.pending && rTeam1.rule && !rTeam1.rule.ownerPub, "public seq=1 rule completes only once ALL named keys sign (no ownerPub)");
await m1.call("cosign.rule", { importRule: rTeam1.rule, at: now });
await m2.call("cosign.rule", { importRule: rTeam1.rule, at: now });
await m3.call("cosign.rule", { importRule: rTeam1.rule, at: now });

// Attack: M1 alone CANNOT change the active rule (needs min=2 of old keys!)
await throwsMatching(
  () => m1.call("cosign.rule", { path: teamPath, act: "pkg.publish", keys: [m1.id.pubHex], min: 1, at: now + 1000 }),
  /needs|min|cosign|quorum/i,
  "Attack: single key (even original proposer) cannot weaken an active rule alone"
);

// Rule change signed by M1 + M2 removes M3 (seq=2)!
const propRmM3 = await m1.call("cosign.rule", {
  path: teamPath, act: "pkg.publish",
  keys: [m1.id.pubHex, m2.id.pubHex], min: 2,
  propose: true, at: now + 2000,
});
const doneRmM3 = await m2.call("cosign.rule", { approveRule: propRmM3.rule, at: now + 2100 });
ok(doneRmM3.ok && doneRmM3.rule.seq === 2 && !doneRmM3.rule.keys.includes(m3.id.pubHex),
  "rule changed to seq=2 (removing lost/old M3) once min=2 of previous keys sign");
await m1.call("cosign.rule", { importRule: doneRmM3.rule, at: now + 2200 });

// Attack: removed signer M3 tries to sign an act under seq=2 -> REFUSED!
const dAfterRm = await m1.call("cosign.start", { path: teamPath, act: "pkg.publish", body: { version: "2.0.0" }, at: now + 3000 });
await throwsMatching(
  () => m3.call("cosign.sign", { draft: dAfterRm.draft, rule: doneRmM3.rule, at: now + 3100 }),
  /not a signer|removed|unauthorized/i,
  "Attack: removed signer M3 cannot sign under updated rule"
);

// Rule change RACE: two conflicting seq=2 rules both validly signed by 2 of [m1,m2,m3] in BOTH arrival orders!
const racePath = ["hub", "raceapp"];
const rRace1 = (await makePublicRule([m1, m2, m3], { path: racePath, act: "pkg.publish", keys: [m1.id.pubHex, m2.id.pubHex, m3.id.pubHex], min: 2, at: now })).rule;
const raceP1 = (await m1.call("cosign.rule", { path: racePath, act: "pkg.publish", keys: [m1.id.pubHex, m2.id.pubHex], min: 2, propose: true, prevRule: rRace1, at: now + 100 })).rule;
const raceD1 = (await m2.call("cosign.rule", { approveRule: raceP1, prevRule: rRace1, at: now + 110 })).rule;
const raceP2 = (await m2.call("cosign.rule", { path: racePath, act: "pkg.publish", keys: [m2.id.pubHex, m3.id.pubHex], min: 2, propose: true, prevRule: rRace1, at: now + 120 })).rule;
const raceD2 = (await m3.call("cosign.rule", { approveRule: raceP2, prevRule: rRace1, at: now + 130 })).rule;
const vRaceA = await bootNode("cs-race-a"), vRaceB = await bootNode("cs-race-b");
await vRaceA.call("cosign.rule", { importRule: rRace1, at: now });
await vRaceA.call("cosign.rule", { importRule: raceD1, at: now + 200 });
const rRaceA = await vRaceA.call("cosign.rule", { importRule: raceD2, at: now + 300 });
await vRaceB.call("cosign.rule", { importRule: rRace1, at: now });
await vRaceB.call("cosign.rule", { importRule: raceD2, at: now + 200 });
const rRaceB = await vRaceB.call("cosign.rule", { importRule: raceD1, at: now + 300 });
ok(rRaceA.contested && rRaceA.rule.hash === raceD1.hash && rRaceB.contested && rRaceB.rule.hash === raceD2.hash,
  "Attack: rule change race keeps first-seen rule and flags contested cleanly in both arrival orders");

// ============================================================================================
// 4. PRE-APPROVAL CAP EXCEEDED ACROSS TWO DEVICES + HARD REFUSALS + INSTANT OFF SWITCH
// ============================================================================================
{
  const ansPar = ["par-multi-1", "par-multi-2", "ParMulti#9"];
  const dev1 = await bootNode("par-dev1", ansPar); dev1.config.deviceId = "p-laptop";
  const dev2 = await bootNode("par-dev2", ansPar); dev2.config.deviceId = "p-phone"; // same parent key, 2nd device!
  const otherPar = await bootNode("par-other");
  const lDevs = wireCosignPeers(dev1, dev2);
  const capPath = ["bond", "child-snacks"];
  const capRule = (await dev1.call("cosign.rule", { path: capPath, act: "bond.pay", keys: [dev1.id.pubHex, otherPar.id.pubHex], min: 2, at: now })).rule;
  await dev2.call("cosign.rule", { importRule: capRule, at: now });
  await otherPar.call("cosign.rule", { importRule: capRule, at: now });

  // Hard refusals: NEVER allow pre-approval on rule changes or key/lock acts!
  await throwsMatching(
    () => dev1.call("cosign.allow", { path: capPath, act: "cosign.rule", cap: 1000, maxCount: 5, until: now + DAY_MS }),
    /forbidden|never|rule/i,
    "pre-approval refuses cosign.rule changes"
  );
  await throwsMatching(
    () => dev1.call("cosign.allow", { path: capPath, act: "lock.rotate", cap: 1000, maxCount: 5, until: now + DAY_MS }),
    /forbidden|never|key/i,
    "pre-approval refuses key/lock acts"
  );

  // Allow small spends: DEFAULT is bound to ONE device (dev1 only!)
  await dev1.call("cosign.allow", { path: capPath, act: "bond.pay", cap: 20000, maxTotal: 30000, maxCount: 5, until: now + DAY_MS, at: now });
  // Attack: dev2 CANNOT use dev1's single-device allowance (even if offline!)
  const aWrongDev = await otherPar.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "cafe", amount: 5000 }, amount: 5000, at: now + 50 });
  await throwsMatching(
    () => dev2.call("cosign.sign", { draft: aWrongDev.draft, auto: true, at: now + 55 }),
    /no_allow|wrong_device|bound/i,
    "default cosign.allow is bound to ONE device (second device cannot spend under it)"
  );

  // Explicit 'all-devices' allowance divides cap strictly across listed devices so TWO 100% OFFLINE devices can NEVER exceed maxTotal!
  lDevs.drop(); // BOTH devices are now 100% OFFLINE from each other!
  const allowMulti = await dev1.call("cosign.allow", {
    path: capPath, act: "bond.pay",
    scope: "all-devices", deviceIds: ["p-laptop", "p-phone"],
    cap: 20000, maxTotal: 30000, maxCount: 4, until: now + DAY_MS, at: now + 60,
  });
  await dev2.call("cosign.allow", { importAllow: allowMulti.allow, at: now + 60 });
  ok(allowMulti.allow.deviceQuota["p-laptop"].maxTotal === 15000 && allowMulti.allow.deviceQuota["p-phone"].maxTotal === 15000,
    "explicit all-devices allowance divides maxTotal=30,000 strictly into 15,000 per device");

  // While 100% OFFLINE: dev1 spends 14,000 (OK <= 15,000), dev2 spends 14,000 (OK <= 15,000) -> total 28,000 <= 30,000!
  const aOff1 = await otherPar.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "cafe", amount: 14000 }, amount: 14000, at: now + 100 });
  const rOff1 = await dev1.call("cosign.sign", { draft: aOff1.draft, auto: true, at: now + 110 });
  const aOff2 = await otherPar.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "bakery", amount: 14000 }, amount: 14000, at: now + 120 });
  const rOff2 = await dev2.call("cosign.sign", { draft: aOff2.draft, auto: true, at: now + 130 });
  ok(rOff1.ok && rOff1.preApproved && rOff2.ok && rOff2.preApproved, "both offline devices spend within their own divided slice");

  // While STILL 100% OFFLINE: dev2 tries 3,000 more (would push combined spend to 31,000 > 30,000!) -> REFUSED!
  const aOffOver = await otherPar.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "cafe", amount: 3000 }, amount: 3000, at: now + 200 });
  await throwsMatching(
    () => dev2.call("cosign.sign", { draft: aOffOver.draft, auto: true, at: now + 210 }),
    /cap_exceeded|quota|maxTotal/i,
    "Attack: two 100% offline devices CANNOT exceed combined maxTotal (divided quota enforces hard cap)"
  );

  // Instant off switch stops even tiny 1,000 spends immediately!
  await dev1.call("cosign.allow", { path: capPath, act: "bond.pay", off: true, at: now + 300 });
  const a3 = await otherPar.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "gum", amount: 1000 }, amount: 1000, at: now + 310 });
  await throwsMatching(
    () => dev1.call("cosign.sign", { draft: a3.draft, auto: true, at: now + 320 }),
    /no_allow|off|disabled/i,
    "instant off switch immediately disables pre-approval"
  );
}

// ============================================================================================
// 5. THOUSAND WAITING ACTS -> MERGED INTO 1 PILE ITEM + SINGLE MERKLE SIGNATURE + HARDWARE SUMMARY!
// ============================================================================================
{
  const pilePath = ["bond", "batch-payouts"];
  const hwSec = new Uint8Array(32).fill(91);
  const hwAddr = O.addressFromSecret(hwSec);
  const hwPrompts = [];
  const hwSigner = async (txt) => { hwPrompts.push(txt); return O.signPersonal(hwSec, txt); };

  const pileRule = (await pA.call("cosign.rule", {
    path: pilePath, act: "bond.pay",
    keys: [pA.id.pubHex, hwAddr],
    min: 2,
    expiryMs: 30 * DAY_MS,
    at: now,
  })).rule;
  await pB.call("cosign.rule", { importRule: pileRule, at: now });

  // Create 1,000 waiting drafts!
  const drafts = [];
  for (let i = 0; i < 1000; i++) {
    const r = await pA.call("cosign.start", {
      path: pilePath, act: "bond.pay",
      body: { to: "u" + i, amount: 1000 + (i % 7) },
      amount: 1000 + (i % 7),
      at: now + i,
    });
    drafts.push(r.draft);
  }
  // Load into pB (acting as signer's host) -> cosign.waiting MUST merge all 1,000 into 1 SINGLE pile item!
  const pileHost = await bootNode("cs-pile-host");
  await pileHost.call("cosign.rule", { importRule: pileRule, at: now });
  for (const dr of drafts) await CS._ingestDraft(pileHost, dr);
  const waiting = (await pileHost.call("cosign.waiting", { forKey: hwAddr, at: now + 2000 })).items;
  ok(waiting.length === 1 && waiting[0].count === 1000 && waiting[0].needsPerson === true && waiting[0].reason === "cosign_needed" && waiting[0].totalAmount > 1000000 && !!waiting[0].digest,
    `1,000 waiting acts merge into 1 single pile item with count=${waiting[0]?.count}, totalAmount=${waiting[0]?.totalAmount}, digest`);

  // Sign ALL 1,000 acts with ONE hardware signature over the Merkle root & readable summary!
  const pileSigned = await pileHost.call("cosign.signPile", {
    ids: drafts.map((d) => d.id),
    address: hwAddr,
    signer: hwSigner,
    at: now + 3000,
  });
  ok(pileSigned.ok && pileSigned.count === 1000 && hwPrompts.length === 1 && hwPrompts[0].includes("Count: 1000") && hwPrompts[0].includes("bond.pay"),
    "cosign.signPile signs 1,000 acts with ONE hardware signature and ONE readable summary");

  // Verify individual acts (#0, #499, #999) ALONE offline with their O(log N) Merkle branch!
  const v0 = await CS.verifyDone(pileSigned.completed[0], pileRule, { at: now + 3500 });
  const v499 = await CS.verifyDone(pileSigned.completed[499], pileRule, { at: now + 3500 });
  const v999 = await CS.verifyDone(pileSigned.completed[999], pileRule, { at: now + 3500 });
  ok(v0.ok && v499.ok && v999.ok, "each act from the 1,000-act Merkle pile verifies ALONE offline via its Merkle branch");

  const directBytes = Buffer.byteLength(JSON.stringify(sB.done), "utf8");
  const merkleBytes = Buffer.byteLength(JSON.stringify(pileSigned.completed[499]), "utf8");
  console.log("COSIGN_ACT_BYTES:", JSON.stringify({ direct2of2: directBytes, merkle1of1000: merkleBytes, branchDepth: pileSigned.completed[499].sigs[hwAddr.toLowerCase()].branch.length }));
  ok(directBytes < 1200 && merkleBytes < 2400, `compact offline claim size: direct=${directBytes} B, merkle(1/1000)=${merkleBytes} B`);
}

// ============================================================================================
// 6. REAL USE 2: Two of three maintainers for pkg.publish at one Hub path!
//    Old version keeps running for everybody until 2nd maintainer co-signs!
// ============================================================================================
{
  const hubPath = ["hub", "maint-demo"];
  const mA = await bootNode("cs-mA");
  const mB = await bootNode("cs-mB");
  const mC = await bootNode("cs-mC");
  const userK = await bootNode("cs-user");

  // userK trusts maintainers (friend circle); publish v1.0 BEFORE cosign rule exists -> runs for everybody!
  await userK.db.writeJSON([...userK.trust.home(), "to", mA.id.traceid, mA.id.pubHex], { tags: ["friend"] }).catch(() => {});
  if (userK.trust.setTags) await userK.trust.setTags(mA.id.pubHex, ["friend"]).catch(() => {});
  const v1 = await mA.call("pkg.publish", { path: hubPath, name: "MaintDemo", version: "1.0.0", source: "container.textContent = 'v1.0';" });
  const v1Claim = (await mA.ledger.at(hubPath)).sort((a, b) => b.ts - a.ts)[0];
  await mB.blobs.put(await mA.blobs.get(v1Claim.hash));
  await mB.blobs.put(await mA.blobs.get(v1Claim.meta));
  const v1Endorse = await mB.db.endorse(hubPath, v1Claim.hash, v1Claim.meta);
  await U.sleep(10);
  for (const h of [v1Claim.hash, v1Claim.meta]) {
    const b = await mA.blobs.get(h); if (b) await userK.blobs.put(b);
  }
  await userK.ledger.merge(Object.assign({ path: hubPath.join("\n") }, v1Claim));
  const stV1 = (await mA.call("pkg.status", { path: hubPath })).items[0];
  ok(stV1 && stV1.newest.version === "1.0.0", "v1.0 runs before cosign rule");

  // Set 2-of-3 self-restraint maintainer rule on ["hub", "maint-demo"] with explicit base:[v1Claim.hash] (NO clocks, ALL 3 keys sign!)
  const mRuleRes = await makePublicRule([mA, mB, mC], {
    path: hubPath, act: "pkg.publish",
    keys: [mA.id.pubHex, mB.id.pubHex, mC.id.pubHex],
    min: 2, base: [v1Claim.hash], at: now,
  });
  const mRule = mRuleRes.rule;
  await mA.call("cosign.rule", { importRule: mRule, at: now });
  await mB.call("cosign.rule", { importRule: mRule, at: now });
  await mC.call("cosign.rule", { importRule: mRule, at: now });

  // Sync ONLY the public `.cosign` civic node claim (NOT importRule!) to an OUTSIDER who NEVER heard of the rule!
  const outsider = await bootNode("cs-outsider");
  await outsider.call("people.link", [mA.id.traceid, mA.id.pubHex, "friend"]);
  await outsider.call("people.link", [mB.id.traceid, mB.id.pubHex, "friend"]);
  await outsider.call("people.link", [mC.id.traceid, mC.id.pubHex, "friend"]);
  const cosignNodePath = [...hubPath, ".cosign"];
  const cosignClaim = (await mC.ledger.at(cosignNodePath)).sort((a, b) => b.ts - a.ts)[0];
  const withPath = (p, c) => Object.assign({ path: p.join("\n") }, c);
  ok(!!cosignClaim, "public path cosign rule lives beside path at <path>/.cosign");
  for (const h of [v1Claim.hash, v1Claim.meta, cosignClaim.hash, cosignClaim.meta]) {
    if (!h) continue;
    const b = (await mA.blobs.get(h)) || (await mC.blobs.get(h)); if (b) await outsider.blobs.put(b);
  }
  await outsider.ledger.merge(withPath(hubPath, v1Claim));
  await outsider.ledger.merge(withPath(hubPath, v1Endorse));
  await outsider.ledger.merge(withPath(cosignNodePath, cosignClaim));

  // Attack: sandboxed app CANNOT raw-write <path>/.cosign (guarded as CIVIC_SEG in core/gate.js!)
  const rogueApp = { path: ["hub", "third", "untrusted"], key: "hub/third/untrusted", name: "untrusted" };
  const rawCivicBlocked = await LT.Gate.exec(outsider, rogueApp, "db.write", [cosignNodePath, U.utf8("{}")]).then(() => false, () => true);
  ok(rawCivicBlocked, "Attack: sandboxed app cannot raw-write <path>/.cosign (guarded in gate CIVIC_SEG)");

  // Attack: stolen maintainer key mC publishes rogue v2.0 ALONE -> IGNORED in trust.best, pkg.versions, pkg.rising, pkg.updates, pkg.status!
  const rogueSrc = U.utf8("container.textContent = 'ROGUE-V2';");
  const rogueHash = await mC.blobs.put(rogueSrc);
  const rogueMeta = await mC.blobs.putJSON({ kind: "app", name: "MaintDemo", version: "2.0.0-rogue", size: rogueSrc.length });
  const rogueClaim = await mC.ledger.claim(mC.id, hubPath, rogueHash, rogueMeta, Date.now() + 3000);
  await outsider.blobs.put(rogueSrc);
  await outsider.blobs.put(await mC.blobs.get(rogueMeta));
  await outsider.ledger.merge(withPath(hubPath, rogueClaim));
  const outBestBefore = await outsider.trust.best(hubPath);
  const outVersBefore = await outsider.call("pkg.versions", { path: hubPath });
  const outRiseBefore = await outsider.call("pkg.rising", { under: ["hub"], fresh: true });
  const outStBefore = (await outsider.call("pkg.status", { path: hubPath })).items[0];
  const outUpBefore = await outsider.call("pkg.updates", { path: hubPath });
  ok(outBestBefore && outBestBefore.hash === v1Claim.hash
    && !outVersBefore.versions.some((v) => v.hash === rogueHash)
    && !outRiseBefore.rows.some((r) => r.hash === rogueHash)
    && outStBefore.newest.version === "1.0.0"
    && (!outUpBefore.length || outUpBefore[0].to.version !== "2.0.0-rogue")
    && (await outsider.call("cosign.waiting")).items.length === 0,
    "Attack: stolen single maintainer's solo publish is ignored across trust.best, pkg.versions, pkg.rising, pkg.status & pkg.updates with ZERO noise");

  // Maintainer A calls pkg.publish for v2.0 -> returns cosign draft, does NOT overwrite live v1.0!
  const pubDraft = await mA.call("pkg.publish", { path: hubPath, name: "MaintDemo", version: "2.0.0", source: "container.textContent = 'v2.0';" });
  ok(pubDraft.pendingCosign === true && pubDraft.status === "draft" && pubDraft.got === 1 && pubDraft.need === 2,
    "pkg.publish under 2-of-3 rule returns cosign draft and holds back external publish");
  ok((await mA.call("pkg.status", { path: hubPath })).items[0].newest.version === "1.0.0",
    "old version v1.0 keeps running for everybody until 2nd maintainer signs");

  // Maintainer B signs the publish draft (or stolen mC + accomplice mB: min 2 is met -> PASSES plainly!)
  const pubDone = await mB.call("cosign.sign", { draft: pubDraft.draft, at: now + 5000 });
  ok(pubDone.ok && pubDone.status === "done" && pubDone.done, "2nd maintainer co-signs and completes publish");
  const commitV2 = await mA.call("pkg.publish", { path: hubPath, name: "MaintDemo", version: "2.0.0", source: "container.textContent = 'v2.0';", cosign: pubDone.done });
  ok(commitV2.hash && !commitV2.pendingCosign, "completed 2-of-3 cosign claim commits v2.0 cleanly");
  const v2Claim = (await mA.ledger.at(hubPath)).sort((a, b) => b.ts - a.ts)[0];
  await mB.blobs.put(await mA.blobs.get(v2Claim.hash));
  await mB.blobs.put(await mA.blobs.get(v2Claim.meta));
  const v2Endorse = await mB.db.endorse(hubPath, v2Claim.hash, v2Claim.meta);
  for (const h of [v2Claim.hash, v2Claim.meta]) {
    const b = await mA.blobs.get(h); if (b) { await userK.blobs.put(b); await outsider.blobs.put(b); }
  }
  await userK.ledger.merge(withPath(hubPath, v2Claim));
  await outsider.ledger.merge(withPath(hubPath, v2Claim));
  await outsider.ledger.merge(withPath(hubPath, v2Endorse));
  ok((await mA.call("pkg.status", { path: hubPath })).items[0].newest.version === "2.0.0"
    && (await outsider.call("pkg.status", { path: hubPath })).items[0].newest.version === "2.0.0"
    && (await CS.verifyDone((await outsider.blobs.getJSON(v2Claim.meta)).cosign, mRule)).ok,
    "everybody (including outsider) now sees verified 2-of-3 co-signed v2.0");

  // Private rule (two parents) MUST NOT write any public node to ledger!
  const privCosignClaims = await pA.ledger.at([...spendPath, ".cosign"]);
  ok(privCosignClaims.length === 0, "private rules (two parents) never write a public .cosign node");

  // Cheap cosign.summary() read call for every repaint!
  const sum = await pA.call("cosign.summary");
  ok(typeof sum.rules === "number" && typeof sum.drafts === "number" && typeof sum.done === "number" && typeof sum.waitingPiles === "number" && typeof sum.waitingActs === "number" && typeof sum.allows === "number",
    "cosign.summary() returns counts-only object cheap enough for every repaint");
}

// ============================================================================================
// 6B. SELF-RESTRAINT ATTACK MATRIX (ALL 9 REQUIRED ATTACKS!)
// ============================================================================================
{
  const withPath = (p, c) => Object.assign({ path: p.join("\n") }, c);
  const copyClaim = async (fromK, toK, p, c) => {
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await fromK.blobs.get(h);
      if (b) await toK.blobs.put(b);
    }
    await toK.ledger.merge(withPath(p, c));
  };

  // --- Attack A: Stranger tries to freeze an app by writing /hub/freeze-app/.cosign with his own keys ---
  {
    const fPath = ["hub", "freeze-app"];
    const fCosign = [...fPath, ".cosign"];
    const dev1 = await bootNode("atk-dev1");
    const dev2 = await bootNode("atk-dev2");
    const badGuy = await bootNode("atk-stranger");
    const viewer = await bootNode("atk-viewer");
    await viewer.call("people.link", [dev1.id.traceid, dev1.id.pubHex, "friend"]);
    await viewer.call("people.link", [dev2.id.traceid, dev2.id.pubHex, "friend"]);
    await viewer.call("people.link", [badGuy.id.traceid, badGuy.id.pubHex, "friend"]);

    // Stranger writes a valid self-rule on fPath hoping to freeze or capture updates!
    await badGuy.call("cosign.rule", { path: fPath, act: "pkg.publish", keys: [badGuy.id.pubHex], min: 1, at: now });
    const badCosignC = (await badGuy.ledger.at(fCosign))[0];
    await copyClaim(badGuy, viewer, fCosign, badCosignC);
    await copyClaim(badGuy, dev1, fCosign, badCosignC);

    // Real developer dev1 (NOT named in stranger's rule) publishes v1.0 & dev2 endorses -> UNTOUCHED!
    const pub1 = await dev1.call("pkg.publish", { path: fPath, name: "FreezeApp", version: "1.0.0", source: "container.textContent='ok';" });
    ok(pub1.hash && !pub1.pendingCosign, "Attack (stranger freezes app): stranger's .cosign rule NEVER blocks unrelated developer pkg.publish");
    const d1c = (await dev1.ledger.at(fPath))[0];
    await copyClaim(dev1, dev2, fPath, d1c);
    const d2c = await dev2.db.endorse(fPath, d1c.hash, d1c.meta);
    await copyClaim(dev1, viewer, fPath, d1c);
    await copyClaim(dev2, viewer, fPath, d2c);
    const vBest = await viewer.trust.best(fPath);
    const vSt = (await viewer.call("pkg.status", { path: fPath })).items[0];
    ok(vBest && vBest.hash === d1c.hash && vSt && vSt.newest.version === "1.0.0",
      "Attack (stranger freezes app): community resolution, votes, and pkg.status are completely untouched by stranger's rule");
  }

  // --- Attack B: Stranger names real maintainers WITHOUT all their signatures (even with forged ownerPub!) ---
  {
    const bPath = ["hub", "forged-maint"];
    const bCosign = [...bPath, ".cosign"];
    const rM1 = await bootNode("atk-rm1");
    const rM2 = await bootNode("atk-rm2");
    const rM3 = await bootNode("atk-rm3");
    const forger = await bootNode("atk-forger");
    const viewer = await bootNode("atk-b-viewer");
    await viewer.call("people.link", [rM1.id.traceid, rM1.id.pubHex, "friend"]);
    await viewer.call("people.link", [rM2.id.traceid, rM2.id.pubHex, "friend"]);

    // Forger constructs a seq=1 rule naming [rM1, rM2, rM3] signed only by forger (with ownerPub: forger!)
    const core = { v: "eus.cosign.rule/1", path: bPath, act: "pkg.publish", keys: [rM1.id.pubHex, rM2.id.pubHex, rM3.id.pubHex].sort(), min: 2, seq: 1, prev: "0".repeat(64) };
    const rHash = U.hex(await U.sha256(U.utf8(U.canon(core))));
    const sigF = U.hex(await forger.id.sign(U.utf8("eus-cosign-rule/1\n" + U.canon(core))));
    const forgedRule = Object.assign({}, core, { hash: rHash, ownerPub: forger.id.pubHex, sigs: { [forger.id.pubHex]: sigF } });
    ok(!(await CS.verifyRuleObject(forgedRule, null)).ok,
      "Attack (stranger names real maintainers): seq=1 public rule with ownerPub & missing named signatures is REJECTED");
    // Also partial signature (only 2 of 3 named keys, missing rM3) MUST fail seq=1 on public path!
    const part1 = await rM1.call("cosign.rule", { path: bPath, act: "pkg.publish", keys: [rM1.id.pubHex, rM2.id.pubHex, rM3.id.pubHex], min: 2, at: now });
    const part2 = await rM2.call("cosign.rule", { approveRule: part1.rule, at: now });
    ok(part1.pending === true && part2.pending === true && !(await CS.verifyRuleObject(part2.rule, null)).ok,
      "Attack (partial seq=1): public first rule with only 2 of 3 named keys signed stays invalid until EVERY named key signs");

    // Even if forger raw-writes forgedRule to <path>/.cosign, viewer ignores it and rM1+rM2 publish normally!
    await forger.db.writeJSON(bCosign, { v: "eus.cosign.node/1", rules: { "pkg.publish": forgedRule }, history: { "pkg.publish": [forgedRule] }, ts: now });
    await copyClaim(forger, viewer, bCosign, (await forger.ledger.at(bCosign))[0]);
    const p1 = await rM1.call("pkg.publish", { path: bPath, name: "ForgedTest", version: "1.0.0", source: "container.textContent='clean';" });
    const c1 = (await rM1.ledger.at(bPath))[0];
    await copyClaim(rM1, rM2, bPath, c1);
    const c2 = await rM2.db.endorse(bPath, c1.hash, c1.meta);
    await copyClaim(rM1, viewer, bPath, c1);
    await copyClaim(rM2, viewer, bPath, c2);
    ok((await viewer.trust.best(bPath))?.hash === c1.hash,
      "Attack (stranger names real maintainers): raw-written forged .cosign node has zero effect on real maintainers");
  }

  // --- Attack C, D, E, F: Ground hash + Backdated version + Stolen maintainer alone vs with accomplice + Laxer rule + Community moves on! ---
  {
    const gPath = ["hub", "grind-app"];
    const gCosign = [...gPath, ".cosign"];
    const k1 = await bootNode("atk-k1");
    const k2 = await bootNode("atk-k2");
    const k3 = await bootNode("atk-k3"); // stolen key!
    const comm1 = await bootNode("atk-comm1");
    const comm2 = await bootNode("atk-comm2");
    const viewer = await bootNode("atk-g-viewer");
    for (const p of [k1, k2, k3, comm1, comm2]) await viewer.call("people.link", [p.id.traceid, p.id.pubHex, "friend"]);

    // Publish v1.0 BEFORE rule, then set 2-of-3 rule listing base: [v1Hash]
    await k1.call("pkg.publish", { path: gPath, name: "GrindApp", version: "1.0.0", source: "container.textContent='v1';" });
    const v1c = (await k1.ledger.at(gPath))[0];
    await copyClaim(k1, k2, gPath, v1c);
    const v1e = await k2.db.endorse(gPath, v1c.hash, v1c.meta);
    const rule1 = (await makePublicRule([k1, k2, k3], {
      path: gPath, act: "pkg.publish", keys: [k1.id.pubHex, k2.id.pubHex, k3.id.pubHex], min: 2, base: [v1c.hash], at: now,
    })).rule;
    await k1.call("cosign.rule", { importRule: rule1, at: now });
    await k2.call("cosign.rule", { importRule: rule1, at: now });
    await copyClaim(k1, viewer, gPath, v1c);
    await copyClaim(k2, viewer, gPath, v1e);
    await copyClaim(k1, viewer, gCosign, (await k1.ledger.at(gCosign))[0]);

    // Attack C (Ground hash) + Attack F (Stolen key signs a laxer seq=1 rule):
    // Stolen k3 grinds expiryMs until its lax seq=1 rule ([k3], min:1) has a STRICTLY LOWER hash than rule1!
    let groundRule = null;
    for (let exp = 1; exp < 2000; exp++) {
      const candCore = { v: "eus.cosign.rule/1", path: gPath, act: "pkg.publish", keys: [k3.id.pubHex], min: 1, seq: 1, prev: "0".repeat(64), expiryMs: exp };
      const ch = U.hex(await U.sha256(U.utf8(U.canon(candCore))));
      if (ch < rule1.hash) {
        const sig3 = U.hex(await k3.id.sign(U.utf8("eus-cosign-rule/1\n" + U.canon(candCore))));
        groundRule = Object.assign({}, candCore, { hash: ch, sigs: { [k3.id.pubHex]: sig3 } });
        break;
      }
    }
    ok(!!groundRule && groundRule.hash < rule1.hash, `Attack (ground hash): stolen k3 ground laxer seq=1 rule with hash ${groundRule?.hash?.slice(0, 8)} < rule1 ${rule1.hash.slice(0, 8)}`);
    await k3.db.writeJSON(gCosign, { v: "eus.cosign.node/1", rules: { "pkg.publish": groundRule }, history: { "pkg.publish": [groundRule] }, ts: now + 100 });
    await copyClaim(k3, viewer, gCosign, (await k3.ledger.at(gCosign))[0]);

    // Attack D (Backdated version): stolen k3 writes a rogue claim backdated to ts = 1000 (1970, WAY before rule1!), NOT in rule1.base!
    const backSrc = U.utf8("container.textContent='BACKDATED-ROGUE';");
    const backHash = await k3.blobs.put(backSrc);
    const backMeta = await k3.blobs.putJSON({ kind: "app", name: "GrindApp", version: "0.9.9-backdated", size: backSrc.length });
    const backClaim = await k3.ledger.claim(k3.id, gPath, backHash, backMeta, 1000);
    await copyClaim(k3, viewer, gPath, backClaim);
    const vAfterBack = await viewer.call("pkg.versions", { path: gPath });
    const bestAfterBack = await viewer.trust.best(gPath);
    ok(bestAfterBack && bestAfterBack.hash === v1c.hash && !vAfterBack.versions.some((v) => v.hash === backHash),
      "Attack (ground hash + laxer rule + backdated version): stolen k3's ground lower-hash laxer rule does NOT replace rule1, and backdated claim NOT in base is IGNORED (no clocks!)");

    // Attack E1 (Stolen maintainer k3 alone with fresh ts -> IGNORED; v1 in base STILL kept!)
    const soloSrc = U.utf8("container.textContent='SOLO-K3';");
    const soloHash = await k3.blobs.put(soloSrc);
    const soloMeta = await k3.blobs.putJSON({ kind: "app", name: "GrindApp", version: "2.0.0-solo", size: soloSrc.length });
    const soloClaim = await k3.ledger.claim(k3.id, gPath, soloHash, soloMeta, now + 5000);
    await copyClaim(k3, viewer, gPath, soloClaim);
    ok((await viewer.trust.best(gPath))?.hash === v1c.hash && !(await viewer.call("pkg.versions", { path: gPath })).versions.some((v) => v.hash === soloHash),
      "Attack (stolen maintainer alone): k3 alone is ignored everywhere; v1 in base stays active");

    // Community moves on WITHOUT maintainers: comm1 + comm2 (NOT named in rule1) back a community fork -> UNTOUCHED!
    const forkSrc = U.utf8("container.textContent='COMMUNITY-FORK';");
    const forkHash = await comm1.blobs.put(forkSrc);
    const forkMeta = await comm1.blobs.putJSON({ kind: "app", name: "GrindApp", version: "1.1.0-comm", size: forkSrc.length });
    const forkC1 = await comm1.ledger.claim(comm1.id, gPath, forkHash, forkMeta, now + 6000);
    await copyClaim(comm1, comm2, gPath, forkC1);
    const forkC2 = await comm2.db.endorse(gPath, forkHash, forkMeta);
    await copyClaim(comm1, viewer, gPath, forkC1);
    await copyClaim(comm2, viewer, gPath, forkC2);
    const vWithComm = await viewer.call("pkg.versions", { path: gPath });
    const commRow = vWithComm.versions.find((v) => v.hash === forkHash);
    ok(commRow && commRow.votes === 2, "Community freedom: claims & votes by people not named in rule are untouched and count normally");

    // Attack E2 (Stolen maintainer k3 WITH one accomplice k2 -> min=2 IS met -> PASSES plainly!)
    const accSrc = "container.textContent='K3+K2-ACCOMPLICE';";
    const accDraft = await k3.call("cosign.start", {
      path: gPath, act: "pkg.publish", rule: rule1,
      body: { name: "GrindApp", version: "2.0.0-acc", srcHash: U.hex(await U.sha256(U.utf8(accSrc))) }, at: now + 7000,
    });
    const accDone = await k2.call("cosign.sign", { draft: accDraft.draft, rule: rule1, at: now + 7100 });
    // Also satisfy k3's own self-inflicted groundRule (since k3 bound itself to groundRule too!) or let k2 (bound only by rule1) publish!
    const accPub = await k2.call("pkg.publish", { path: gPath, name: "GrindApp", version: "2.0.0-acc", source: accSrc, cosign: accDone.done });
    const accC1 = (await k2.ledger.at(gPath)).sort((a, b) => b.ts - a.ts)[0];
    await copyClaim(k2, viewer, gPath, accC1);
    await copyClaim(k2, comm1, gPath, accC1);
    const accC2 = await comm1.db.endorse(gPath, accC1.hash, accC1.meta);
    await copyClaim(comm1, viewer, gPath, accC2);
    const vAfterAcc = await viewer.call("pkg.versions", { path: gPath });
    ok(accPub.hash && vAfterAcc.versions.some((v) => v.hash === accC1.hash && v.votes >= 2),
      "Stolen maintainer k3 + accomplice k2 meets min=2 -> PASSES plainly (2-of-3 cannot stop 2 colluding keys)");
  }

  // --- Attack G: Two rules at once (m1 bound by BOTH Rule A [m1,m2] and Rule B [m1,m3]) ---
  {
    const tPath = ["hub", "two-rules-app"];
    const tCosign = [...tPath, ".cosign"];
    const a1 = await bootNode("atk-2r-1");
    const a2 = await bootNode("atk-2r-2");
    const a3 = await bootNode("atk-2r-3");
    const viewer = await bootNode("atk-2r-viewer");
    for (const p of [a1, a2, a3]) await viewer.call("people.link", [p.id.traceid, p.id.pubHex, "friend"]);

    const ruleA = (await makePublicRule([a1, a2], { path: tPath, act: "pkg.publish", keys: [a1.id.pubHex, a2.id.pubHex], min: 2, at: now })).rule;
    const ruleB = (await makePublicRule([a1, a3], { path: tPath, act: "pkg.publish", keys: [a1.id.pubHex, a3.id.pubHex], min: 2, at: now + 10 })).rule;
    await copyClaim(a2, viewer, tCosign, (await a2.ledger.at(tCosign))[0]);
    await copyClaim(a3, viewer, tCosign, (await a3.ledger.at(tCosign))[0]);

    const src2 = "container.textContent='two-rules-v1';";
    const h2 = U.hex(await U.sha256(U.utf8(src2)));
    const dA = await a1.call("cosign.start", { path: tPath, act: "pkg.publish", rule: ruleA, body: { name: "TwoRules", version: "1.0.0", srcHash: h2 }, at: now + 100 });
    const doneA = (await a2.call("cosign.sign", { draft: dA.draft, rule: ruleA, at: now + 110 })).done;

    // Claim by a1 with ONLY ruleA's proof fails ruleB -> IGNORED!
    await a1.blobs.put(U.utf8(src2));
    const metaOnlyA = await a1.blobs.putJSON({ kind: "app", name: "TwoRules", version: "1.0.0", cosign: doneA, size: src2.length });
    const cOnlyA = await a1.ledger.claim(a1.id, tPath, h2, metaOnlyA, now + 200);
    await copyClaim(a1, viewer, tPath, cOnlyA);
    const chkOnlyA = await CS.claimCounts(viewer, tPath, cOnlyA);
    ok(!chkOnlyA.ok, "Attack (two rules at once): claim by a1 satisfying ONLY Rule A fails Rule B and is IGNORED");

    // Claim by a1 with proofs for BOTH Rule A and Rule B -> COUNTS!
    const dB = await a1.call("cosign.start", { path: tPath, act: "pkg.publish", rule: ruleB, body: { name: "TwoRules", version: "1.0.0", srcHash: h2 }, at: now + 250 });
    const doneB = (await a3.call("cosign.sign", { draft: dB.draft, rule: ruleB, at: now + 260 })).done;
    const metaBoth = await a1.blobs.putJSON({ kind: "app", name: "TwoRules", version: "1.0.0", cosign: [doneA, doneB], size: src2.length });
    const cBoth = await a1.ledger.claim(a1.id, tPath, h2, metaBoth, now + 300);
    await copyClaim(a1, viewer, tPath, cBoth);
    const chkBoth = await CS.claimCounts(viewer, tPath, cBoth);
    ok(chkBoth.ok && chkBoth.bound === true, "Two rules at once: claim satisfying BOTH Rule A and Rule B counts cleanly");
  }

  // --- Attack H: Rule arrives LATE after viewer ALREADY switched to lone claim -> quiet revert, ONE journal line! ---
  {
    const lPath = ["hub", "late-rule-app"];
    const lCosign = [...lPath, ".cosign"];
    const lm1 = await bootNode("atk-late-m1");
    const lm2 = await bootNode("atk-late-m2");
    const lm3 = await bootNode("atk-late-m3");
    const viewer = await bootNode("atk-late-viewer");
    for (const p of [lm1, lm2, lm3]) await viewer.call("people.link", [p.id.traceid, p.id.pubHex, "friend"]);
    LT.Pkg._setConfig(viewer, { settleMs: 0, maxCoalesceMs: 0 });

    // 1. v1.0 published and installed/active on viewer!
    await lm1.call("pkg.publish", { path: lPath, name: "LateApp", version: "1.0.0", source: "container.textContent='v1-good';" });
    const v1c = (await lm1.ledger.at(lPath))[0];
    await copyClaim(lm1, lm2, lPath, v1c);
    const v1e = await lm2.db.endorse(lPath, v1c.hash, v1c.meta);
    await copyClaim(lm1, viewer, lPath, v1c);
    await copyClaim(lm2, viewer, lPath, v1e);
    await viewer.call("pkg.act", { path: lPath, action: "install" });
    ok((await viewer.call("pkg.status", { path: lPath })).items[0].runs.hash === v1c.hash, "late-rule setup: viewer initially runs v1.0");

    // 2. Maintainers set 2-of-3 rule (base: [v1c.hash]) — NOT delivered to viewer yet!
    const lateRule = (await makePublicRule([lm1, lm2, lm3], {
      path: lPath, act: "pkg.publish", keys: [lm1.id.pubHex, lm2.id.pubHex, lm3.id.pubHex], min: 2, base: [v1c.hash], at: now,
    })).rule;
    const lateCosignClaim = (await lm3.ledger.at(lCosign))[0];

    // 3. Before viewer hears about the rule, stolen lm3 publishes rogue v2 AND viewer switches to it (e.g. tracking lm3 / lone claim backed)!
    const rogueS = U.utf8("container.textContent='v2-rogue-late';");
    const rogueH = await lm3.blobs.put(rogueS);
    const rogueM = await lm3.blobs.putJSON({ kind: "app", name: "LateApp", version: "2.0.0-rogue", size: rogueS.length });
    const rogueC = await lm3.ledger.claim(lm3.id, lPath, rogueH, rogueM, now + 5000);
    await copyClaim(lm3, viewer, lPath, rogueC);
    // Viewer explicitly switches to rogueH while unaware of the rule (simulates auto-switch before rule arrived!)
    await viewer.call("pkg.act", { path: lPath, action: "switch", hash: rogueH });
    ok((await viewer.call("pkg.status", { path: lPath })).items[0].runs.hash === rogueH,
      "Attack (rule arrives late): before rule arrives, viewer switched to lone claim v2-rogue");

    // 4. NOW the .cosign rule arrives late!
    let alertCount = 0;
    const prevAlert = LT.ui && LT.ui.alert;
    if (LT.ui) LT.ui.alert = async () => { alertCount++; };
    await copyClaim(lm3, viewer, lCosign, lateCosignClaim);
    await U.sleep(220); // let db.watch reconcile run
    await viewer.call("pkg.updates", { path: lPath });
    await viewer.call("pkg.updates", { path: lPath }); // 2nd call must NOT add a 2nd journal line!
    if (LT.ui) LT.ui.alert = prevAlert;

    const stAfterLate = (await viewer.call("pkg.status", { path: lPath })).items[0];
    const resolvedAfterLate = U.text(await viewer.db.resolve(lPath));
    const actLog = (await viewer.call("pkg.activity", { limit: 50 })).entries.filter((e) => e.action === "revert" && e.reason === "cosign_withdrawn");
    ok(stAfterLate.runs.hash === v1c.hash && resolvedAfterLate === "container.textContent='v1-good';"
      && alertCount === 0 && actLog.length === 1 && actLog[0].fromHash === rogueH && actLog[0].toHash === v1c.hash,
      `Attack (rule arrives late): quietly reverted to last good v1.0 with 0 alerts and EXACTLY 1 journal line (got ${actLog.length})`);
  }

  // --- Attack H2: Measured wire window when `.cosign` travels WITH the path's claims over real Port + Live! ---
  {
    const wPath = ["hub", "coship-app"];
    const wCosign = [...wPath, ".cosign"];
    const wm1 = await bootNode("atk-wire-m1");
    const wm2 = await bootNode("atk-wire-m2");
    const receiver = await bootNode("atk-wire-rx");
    // Enable Port live & covenant between wm1 and receiver on /hub (L catalog mode!)
    await wm1.trust.tagUser("friend", receiver.id.pubHex, { traceid: receiver.id.traceid });
    await receiver.trust.tagUser("friend", wm1.id.pubHex, { traceid: wm1.id.traceid });
    await receiver.trust.tagUser("friend", wm2.id.pubHex, { traceid: wm2.id.traceid });
    await wm1.trust.setPathTags(["hub"], ["E:3600:L:O:friend"]);
    await receiver.trust.setPathTags(["hub"], ["E:3600:L:O:friend"]);
    const p1 = await wm1.trust.policyFor(receiver.id.pubHex, { dwellMs: 3000 });
    const p2 = await receiver.trust.policyFor(wm1.id.pubHex, { dwellMs: 3000 });
    p1.live = wm1.port.live ? wm1.port.live.advertise() : 240;
    p2.live = receiver.port.live ? receiver.port.live.advertise() : 240;
    await wm1.port._installJobs(receiver.id.pubHex, p1, p2);
    await receiver.port._installJobs(wm1.id.pubHex, p2, p1);
    wm1.port._peerPolicy.set(receiver.id.pubHex, p2);
    receiver.port._peerPolicy.set(wm1.id.pubHex, p1);

    // Seed v1 and 2-of-2 rule on wm1 BEFORE wiring receiver!
    await wm1.call("pkg.publish", { path: wPath, name: "CoShip", version: "1.0.0", source: "container.textContent='v1';" });
    const wv1 = (await wm1.ledger.at(wPath))[0];
    const wRule = (await makePublicRule([wm1, wm2], { path: wPath, act: "pkg.publish", keys: [wm1.id.pubHex, wm2.id.pubHex], min: 2, base: [wv1.hash], at: now })).rule;
    await wm1.call("cosign.rule", { importRule: wRule, at: now });

    // Wire real Port frame pipes (measure arrival timestamps of path claim vs .cosign rule + body!)
    let claimSeenAt = 0, cosignSeenAt = 0, cosignBodyAt = 0;
    const unwatchW = receiver.db.watch(["hub"], (p, _pub, rec) => {
      if (p === wPath.join("\n") && !claimSeenAt) claimSeenAt = Date.now();
      if (p === wCosign.join("\n") && !cosignSeenAt) {
        cosignSeenAt = Date.now();
        if (rec && rec.hash) {
          receiver.blobs.has(rec.hash).then((has) => { if (has && !cosignBodyAt) cosignBodyAt = Date.now(); });
        }
      }
    });
    const toRx = { sid: "rx", pub: receiver.id.pubHex, traceid: receiver.id.traceid, authed: true, send(h, pay) { setTimeout(() => receiver.frames.dispatch(toTx, h, pay), 1); return true; } };
    const toTx = { sid: "tx", pub: wm1.id.pubHex, traceid: wm1.id.traceid, authed: true, send(h, pay) { setTimeout(() => wm1.frames.dispatch(toRx, h, pay), 1); return true; } };
    wm1.p2p.byPub.set(receiver.id.pubHex, toRx);
    receiver.p2p.byPub.set(wm1.id.pubHex, toTx);
    // Start Port on both peers (bootNode had stopped it) and run a real Port pull + live co-ship!
    wm1.port.running = true;
    receiver.port.running = true;
    const sRx = receiver.port._session(toTx, true);
    sRx.gotPolicy = true; sRx.sentPolicy = true;
    const sTx = wm1.port._session(toRx, false);
    sTx.gotPolicy = true; sTx.sentPolicy = true;
    toTx.send({ t: "port.pull", paths: ["hub"] });
    const synced = await waitUntil(async () => {
      const c1 = (await receiver.ledger.at(wPath)).length > 0;
      const cc = await receiver.ledger.at(wCosign);
      const hasBody = cc.length > 0 && cc[0].hash && (await receiver.blobs.has(cc[0].hash));
      if (hasBody && !cosignBodyAt) cosignBodyAt = Date.now();
      return !!(c1 && hasBody);
    }, 3000, 5);
    unwatchW();
    wm1.port.stop(); receiver.port.stop();
    wm1.p2p.byPub.delete(receiver.id.pubHex);
    receiver.p2p.byPub.delete(wm1.id.pubHex);

    const claimToRuleMs = cosignSeenAt && claimSeenAt ? Math.max(0, cosignSeenAt - claimSeenAt) : -1;
    const claimToBodyMs = cosignBodyAt && claimSeenAt ? Math.max(0, cosignBodyAt - claimSeenAt) : -1;
    console.log("COSIGN_WIRE_WINDOW:", JSON.stringify({ synced, ruleBeforeOrWithClaim: cosignSeenAt <= claimSeenAt, claimToRuleMs, claimToBodyMs }));
    ok(synced && cosignSeenAt > 0 && claimSeenAt > 0 && cosignSeenAt <= claimSeenAt && claimToBodyMs >= 0 && claimToBodyMs < 500,
      `Co-shipped .cosign rule arrives WITH/AHEAD of path claim over Port (ruleDelta=${claimToRuleMs}ms, bodyDelta=${claimToBodyMs}ms)`);
  }

  // --- Attack I: 1,000 junk .cosign nodes at ONE path -> cost MUST stay strictly bounded! ---
  {
    const jPath = ["hub", "junk-flood-app"];
    const jCosign = [...jPath, ".cosign"];
    const jm1 = await bootNode("atk-jm1");
    const jm2 = await bootNode("atk-jm2");
    const viewer = await bootNode("atk-j-viewer");
    await viewer.call("people.link", [jm1.id.traceid, jm1.id.pubHex, "friend"]);
    await viewer.call("people.link", [jm2.id.traceid, jm2.id.pubHex, "friend"]);

    await jm1.call("pkg.publish", { path: jPath, name: "JunkApp", version: "1.0.0", source: "container.textContent='v1-clean';" });
    const jv1 = (await jm1.ledger.at(jPath))[0];
    await copyClaim(jm1, jm2, jPath, jv1);
    const jv1e = await jm2.db.endorse(jPath, jv1.hash, jv1.meta);
    const jRule = (await makePublicRule([jm1, jm2], { path: jPath, act: "pkg.publish", keys: [jm1.id.pubHex, jm2.id.pubHex], min: 2, base: [jv1.hash], at: now })).rule;
    await copyClaim(jm1, viewer, jPath, jv1);
    await copyClaim(jm2, viewer, jPath, jv1e);
    await copyClaim(jm2, viewer, jCosign, (await jm2.ledger.at(jCosign))[0]);

    // Flood 1,000 junk .cosign claims from 1,000 distinct sybil pubs directly into viewer's ledger!
    const fakeSig = "a".repeat(128);
    const forgedDocHash = await viewer.blobs.putJSON({
      v: "eus.cosign.node/1",
      rules: { "pkg.publish": { v: "eus.cosign.rule/1", path: jPath, act: "pkg.publish", keys: [jm1.id.pubHex, jm2.id.pubHex].sort(), min: 1, seq: 1, prev: "0".repeat(64), sigs: { [jm1.id.pubHex]: fakeSig, [jm2.id.pubHex]: fakeSig } } },
    });
    const garbageHash = await viewer.blobs.put(U.utf8("not-json-{{{"));
    const pKey = jCosign.join("\n");
    for (let i = 0; i < 1000; i++) {
      const sybilPub = i.toString(16).padStart(64, "0");
      let h;
      if (i % 3 === 0) h = forgedDocHash;
      else if (i % 3 === 1) h = garbageHash;
      else h = await viewer.blobs.putJSON({
        v: "eus.cosign.node/1",
        rules: { "pkg.publish": { v: "eus.cosign.rule/1", path: jPath, act: "pkg.publish", keys: [sybilPub], min: 1, seq: 1, prev: "0".repeat(64), sigs: { [sybilPub]: fakeSig } } },
      });
      await viewer.ledger.tree.set(pKey + "\n\u0001" + sybilPub, { hash: h, meta: "", ts: now + i, sig: fakeSig });
    }
    const totalCosignClaims = (await viewer.ledger.at(jCosign)).length;

    // Also add a lone rogue claim from jm2 (must still be rejected despite 1,000 junk nodes!)
    const jRogueSrc = U.utf8("container.textContent='JUNK-ROGUE';");
    const jRogueH = await jm2.blobs.put(jRogueSrc);
    const jRogueM = await jm2.blobs.putJSON({ kind: "app", name: "JunkApp", version: "2.0.0-rogue", size: jRogueSrc.length });
    const jRogueC = await jm2.ledger.claim(jm2.id, jPath, jRogueH, jRogueM, now + 9000);
    await copyClaim(jm2, viewer, jPath, jRogueC);

    const t0 = Date.now();
    const bestJunk = await viewer.trust.best(jPath);
    const coldMs = Date.now() - t0;
    const t1 = Date.now();
    const versJunk = await viewer.call("pkg.versions", { path: jPath });
    const warmMs = Date.now() - t1;
    console.log("COSIGN_JUNK_1000:", JSON.stringify({ totalCosignClaims, coldMs, warmMs }));
    ok(totalCosignClaims >= 1001 && bestJunk && bestJunk.hash === jv1.hash
      && !versJunk.versions.some((v) => v.hash === jRogueH)
      && coldMs < 1500 && warmMs < 200,
      `Attack (1,000 junk .cosign nodes): real rule still enforced, bounded cost (cold=${coldMs}ms, warm=${warmMs}ms)`);
  }
}

// ============================================================================================
// 7. SIGNER OFFLINE FOR A WEEK -> catches up draft on reconnect, signs, completes!
// ============================================================================================
{
  const wkPath = ["bond", "week-offline"];
  const s1 = await bootNode("cs-wk1");
  const s2 = await bootNode("cs-wk2");
  const wkRule = (await s1.call("cosign.rule", { path: wkPath, act: "bond.pay", keys: [s1.id.pubHex, s2.id.pubHex], min: 2, expiryMs: 30 * DAY_MS, at: now })).rule;
  await s2.call("cosign.rule", { importRule: wkRule, at: now });

  // S1 starts draft while S2 is OFFLINE!
  const wkDraft = await s1.call("cosign.start", { path: wkPath, act: "bond.pay", body: { to: "rent", amount: 80000 }, amount: 80000, at: now });
  // 7 days later, S2 reconnects -> S1 automatically catches up pending draft over P2P!
  const tWeek = now + 7 * DAY_MS;
  const lWk = wireCosignPeers(s1, s2);
  const gotDraft = await waitUntil(async () => (await s2.call("cosign.waiting", { at: tWeek })).items.length === 1, 2000);
  ok(gotDraft, "signer offline for a week receives pending draft automatically on reconnect");
  const wkSigned = await s2.call("cosign.sign", { id: wkDraft.draft.id, at: tWeek });
  const s1Done = await waitUntil(async () => {
    const st = await s1.call("cosign.status", { id: wkDraft.draft.id });
    return st && st.status === "done";
  }, 2000);
  ok(wkSigned.ok && wkSigned.status === "done" && s1Done, "offline-for-a-week signer signs and both sides converge to completed claim");
  lWk.drop();
}

// ============================================================================================
// 8. APP REFUSAL: Sandboxed app CANNOT call ANY signing/mutating cosign.* method!
// ============================================================================================
{
  const app = { path: ["hub", "third", "untrusted"], key: "hub/third/untrusted", name: "untrusted" };
  const hostMethods = ["rule", "sign", "signPile", "allow", "cancel"];
  let refused = 0;
  for (const m of hostMethods) {
    const r = await LT.Gate.exec(pA, app, "call", ["cosign." + m, {}]).then(() => "ok", () => "refused");
    if (r === "refused") refused++;
  }
  ok(refused === hostMethods.length, `Attack: sandboxed app refused on ALL ${hostMethods.length} host-only cosign.* methods (${refused}/${hostMethods.length})`);
  // Agent/app MAY inspect read-only status & waiting (or prepare unsigned draft via start({ sign: false })) without signing!
  const agentSt = await LT.Gate.exec(pA, app, "call", ["cosign.waiting", {}]);
  ok(agentSt && Array.isArray(agentSt.items), "agent/app may inspect cosign.waiting without signing power");
}

console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
