// node test/wallet-attack.mjs - what a thief may try against wallet delegation and recovery
import { readFileSync } from "fs";
import { dirname, join, extname } from "path";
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
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/bond.js",
  "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/wallet.js",
  "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const O = LT.Outer;
const W = LT.Wallet;

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name + "2", name + "3"], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

/** Software secp256k1 wallet + fake EIP-1193 provider (supports EIP-712, EIP-191, and non-deterministic signing). */
function makeFakeWallet(seedByte, opts = {}) {
  const secret = new Uint8Array(32).fill(seedByte);
  secret[0] = (seedByte * 7 + 3) & 0xff;
  secret[31] = (seedByte * 13 + 5) & 0xff;
  const address = O.addressFromSecret(secret);
  const seenPrompts = [];

  async function signDigestRaw(digest) {
    if (opts.nonDeterministic) {
      const extraEntropy = new Uint8Array(32);
      crypto.getRandomValues(extraEntropy);
      const raw = await LT._noble.secp256k1.signAsync(digest, secret, { prehash: false, format: "recovered", extraEntropy });
      const rec = raw[0], r = raw.subarray(1, 33), s = raw.subarray(33, 65), v = rec + 27;
      return "0x" + LT.U.hex(r) + LT.U.hex(s) + v.toString(16).padStart(2, "0");
    }
    return O.signTypedData ? null : null;
  }

  const provider = {
    isMetaMask: true,
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [address];
      if (method === "eth_signTypedData_v4") {
        if (opts.noTypedData) throw Object.assign(new Error("Method not supported"), { code: -32601 });
        const [addr, rawJson] = params;
        const td = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
        seenPrompts.push({ method, addr, statement: td.message && td.message.statement, domain: td.domain });
        if (opts.nonDeterministic) return signDigestRaw(O.eip712Digest(O.normTypedData(td)));
        return O.signTypedData(secret, td);
      }
      if (method === "personal_sign") {
        const [msgHex, addr] = params;
        const text = LT.U.text(LT.U.unhex(String(msgHex).replace(/^0x/i, "")));
        seenPrompts.push({ method, addr, statement: text });
        if (opts.nonDeterministic) return signDigestRaw(O.eip191Digest(text));
        return O.signPersonal(secret, text);
      }
      throw new Error("Unsupported RPC: " + method);
    },
  };
  return { secret, address, provider, seenPrompts };
}

const V = await bootNode("viewer"), owner = await bootNode("owner"), thief = await bootNode("thief"), next = await bootNode("next");
const wal = makeFakeWallet(33), now = Date.now();
const base = await owner.call("wallet.link", { provider: wal.provider });
const verify = (claims, x = {}) => V.call("wallet.verify", Object.assign({ claims }, x));

// 1. A stolen wallet key must not skip the contest by claiming a huge sequence number.
const honest = await next.call("wallet.rotate", { provider: wal.provider, prevClaim: base.claim, oldId: owner.id });
const jump = await thief.call("wallet.rotate", { provider: wal.provider, prevClaim: base.claim, seq: 9999 });
const r1 = await verify([base.claim, honest.claim, jump.claim]);
ok(r1.eusPub !== thief.id.pubHex, "a huge sequence number does not beat a rotation co-signed by the old key");

// 2. An unopposed rotation by the wallet alone must not take the identity at once.
const solo = await thief.call("wallet.rotate", { provider: wal.provider, prevClaim: base.claim });
const r2 = await verify([base.claim, solo.claim]);
ok(r2.eusPub !== thief.id.pubHex, "a wallet-only rotation waits before it takes over");

// 3. A backdated statement must not skip the waiting window or win the tie-break.
const fair = await next.call("wallet.rotate", { provider: wal.provider, prevClaim: base.claim });
const back = await thief.call("wallet.rotate", { provider: wal.provider, prevClaim: base.claim, issued: now - 40 * 86400000, expires: 0 });
const r3 = await verify([base.claim, fair.claim, back.claim], { at: now + 3 * 86400000 });
ok(r3.eusPub !== thief.id.pubHex, "a backdated rotation does not win");

// 4. A stranger's key must not revoke somebody else's delegation.
const rev = await thief.call("wallet.revoke", { hash: base.claim.hash, by: "eus" }).catch(() => null);
const r4 = await verify([base.claim], { revocations: rev ? [rev.revocation] : [] });
ok(r4.ok && r4.eusPub === owner.id.pubHex, "a stranger cannot revoke my delegation");

// 5. Self-made friends must not recover somebody else's account.
const f1 = await bootNode("sock1"), f2 = await bootNode("sock2");
const grab = await thief.call("wallet.rotate", { mode: "kin", oldPub: owner.id.pubHex, notifyBonds: false });
const c1 = await f1.call("wallet.confirm", { claim: grab.claim }), c2 = await f2.call("wallet.confirm", { claim: grab.claim });
const r5 = await verify([grab.claim], { kinConfirmations: [c1.confirmation, c2.confirmation] });
ok(!r5.ok, "confirmations from strangers do not count as kin");

// 6. An app must not vouch for a key change in my name.
const app = { path: ["hub", "third", "untrusted"], key: "hub/third/untrusted", name: "untrusted" };
const asApp = await LT.Gate.exec(owner, app, "call", ["wallet.confirm", { claim: grab.claim }]).then(() => "signed", () => "refused");
ok(asApp === "refused", "an app cannot confirm a rotation as me");

// 7. A stranger's wallet cannot revoke my delegation or strip my old key's co-sign privilege.
const evilWal = makeFakeWallet(99);
const fakeRevBody = {
  v: W.REVOKE_V,
  targetHash: base.claim.hash,
  address: evilWal.address,
  eusPub: owner.id.pubHex,
  seq: 0,
  issued: now,
  nonce: "11223344556677881122334455667788",
};
fakeRevBody.walletSig = await O.signTypedData(evilWal.secret, await W.buildRevocationTypedData(fakeRevBody));
fakeRevBody.sigType = "eip712";
const r7 = await verify([base.claim, honest.claim, solo.claim], { revocations: [fakeRevBody] });
ok(r7.ok && r7.eusPub === next.id.pubHex && r7.resolvedBy === "old-key-cosign",
  "a stranger wallet cannot revoke my delegation or strip old-key co-sign privilege");

// 8. A solo backdated wallet-only claim must not skip this device's local waiting window.
const backSolo = await thief.call("wallet.rotate", { provider: wal.provider, prevClaim: base.claim, issued: now - 30 * 86400000, expires: 0 });
const vFresh = await bootNode("fresh-viewer");
const r8 = await vFresh.call("wallet.verify", { claims: [base.claim, backSolo.claim], seenNow: now, at: now + 1000, waitMs: 24 * 3600000 });
ok(!r8.ok && r8.status === "waiting" && r8.eusPub === owner.id.pubHex,
  "a backdated solo rotation cannot skip this device's local waiting window");

// 9. An old-key objection during the wait blocks timeout takeover even long after waitMs.
const objection = await owner.call("wallet.object", { claim: backSolo.claim, reason: "wallet stolen" });
const r9 = await vFresh.call("wallet.verify", { claims: [base.claim, backSolo.claim], objections: [objection.objection], at: now + 30 * 86400000, waitMs: 24 * 3600000 });
ok(!r9.ok && r9.status === "objected" && r9.eusPub === owner.id.pubHex,
  "an old-key objection permanently blocks timeout takeover until kin majority decides");

// 10. Unripe or post-loss bond evidence must not count as kin for recovery.
async function makeBond(id1, id2, days, daysAgo) {
  const Bond = LT.Bond;
  const [a, b] = id1.pubHex < id2.pubHex ? [id1, id2] : [id2, id1];
  const eid = await Bond.edgeId(a.pubHex, b.pubHex);
  const baseDay = Bond.utcDay(now) - daysAgo;
  const genCore = { v: 1, edge: eid, a: a.pubHex, b: b.pubHex, day: baseDay - days, ts: now - (days + daysAgo) * Bond.DAY_MS };
  const genesis = Object.assign({}, genCore, {
    sigA: LT.U.hex(await a.sign(Bond.genesisPayload(genCore))),
    sigB: LT.U.hex(await b.sign(Bond.genesisPayload(genCore))),
  });
  const baseCore = { v: 1, edge: eid, day: baseDay, n: days, net: 0, cut: {} };
  const base = Object.assign({}, baseCore, {
    sigA: LT.U.hex(await a.sign(Bond.basePayload(baseCore))),
    sigB: LT.U.hex(await b.sign(Bond.basePayload(baseCore))),
  });
  return { genesis, base };
}
const unripeEvidence = [await makeBond(owner.id, f1.id, 10, 2), await makeBond(owner.id, f2.id, 39, 2)];
const r10a = await verify([grab.claim], { kinConfirmations: [c1.confirmation, c2.confirmation], bondEvidence: unripeEvidence });
ok(!r10a.ok && r10a.status === "pending_kin_unknown", "unripe (<40d) bonds do not count as kin");
const postLossEvidence = [await makeBond(owner.id, f1.id, 50, -5), await makeBond(owner.id, f2.id, 50, -5)];
const r10b = await verify([grab.claim], { kinConfirmations: [c1.confirmation, c2.confirmation], bondEvidence: postLossEvidence });
ok(!r10b.ok && r10b.status === "pending_kin_unknown", "post-loss bonds do not count as kin");

// 11. ingestClaim must refuse invalid claims (forged walletSig or forged eusSig) and never store them!
const vIngest = await bootNode("ingest-guard");
const forgedClaim = Object.assign({}, base.claim, { eusPub: thief.id.pubHex });
const forgedBlob = await vIngest.blobs.putJSON(forgedClaim);
const storedForged = await W._ingestClaim(vIngest, { path: ["key", thief.id.traceid, thief.id.pubHex, "wallet", wal.address.toLowerCase()].join("\n"), pub: thief.id.pubHex, hash: forgedBlob });
const bucketAfterForged = W._state(vIngest).byRoot.get(wal.address.toLowerCase());
ok(!storedForged && (!bucketAfterForged || bucketAfterForged.claims.size === 0),
  "ingestClaim rejects and never stores an invalid claim");

// 12. Flood compaction: flooding backdated rivals + unlinked seq jumps in BOTH arrival orders
//     must never evict the settled claim or the co-signed honest rotation, and must be order-independent!
const floodClaims = [];
for (let i = 0; i < 25; i++) {
  const sp = await bootNode("spam-" + i);
  const fc = await sp.call("wallet.rotate", { provider: wal.provider, prevClaim: base.claim, issued: now - (50 + i) * 86400000, expires: 0 });
  floodClaims.push(fc.claim);
}
const allSet = [base.claim, honest.claim, jump.claim, ...floodClaims];
async function ingestSequence(seq) {
  const k = await bootNode("flood-" + Math.random().toString(36).slice(2, 8));
  for (const cl of seq) {
    const h = await k.blobs.putJSON(cl);
    await W._ingestClaim(k, { path: ["key", cl.eusTid, cl.eusPub, "wallet", wal.address.toLowerCase()].join("\n"), pub: cl.eusPub, hash: h });
  }
  const b = W._state(k).byRoot.get(wal.address.toLowerCase());
  const ver = await k.call("wallet.verify", { address: wal.address });
  return { kept: [...b.claims.keys()].sort(), orphans: [...b.orphans.keys()].sort(), ver };
}
const floodFwd = await ingestSequence(allSet);
const floodRev = await ingestSequence(allSet.slice().reverse());
ok(floodFwd.ver.ok && floodFwd.ver.eusPub === next.id.pubHex && floodRev.ver.ok && floodRev.ver.eusPub === next.id.pubHex
  && JSON.stringify(floodFwd.kept) === JSON.stringify(floodRev.kept),
  "backdated + unlinked flood cannot evict settled or co-signed honest rotation");
const rivalSet = [base.claim, ...floodClaims];
const rivalFwd = await ingestSequence(rivalSet);
const rivalRev = await ingestSequence(rivalSet.slice().reverse());
ok(JSON.stringify(rivalFwd.kept) === JSON.stringify(rivalRev.kept)
  && !rivalFwd.ver.ok && rivalFwd.ver.status === "contested" && rivalFwd.ver.eusPub === owner.id.pubHex
  && rivalFwd.kept.length <= W.MAX_CANDIDATES + 1 && rivalFwd.orphans.length <= W.MAX_ORPHANS,
  "compaction under rival flooding is bounded, pins settled claim, and is strictly arrival-order-independent");

// ============================================================================================
// Second-round security attacks (13..18)
// ============================================================================================

// 13. Late objection must NOT reverse an already-settled rotation on a device,
//     AND a sandboxed app must NOT pin a settled state by passing custom at/waitMs/seenAt!
const vSettle = await bootNode("settle-viewer");
const wal13 = makeFakeWallet(61);
const old13 = await bootNode("old13"), new13 = await bootNode("new13"), rival13 = await bootNode("rival13");
const g13 = await old13.call("wallet.link", { provider: wal13.provider });
const rot13 = await new13.call("wallet.rotate", { provider: wal13.provider, prevClaim: g13.claim });
// First verify with short waitMs (custom param) must NOT persist settled!
const appPin = await LT.Gate.exec(vSettle, app, "call", ["wallet.verify", { claims: [g13.claim, rot13.claim], at: Date.now() + 30 * 86400000, waitMs: 1 }]);
ok(!appPin.ok && appPin.status === "waiting" && appPin.eusPub === old13.id.pubHex,
  "sandboxed app cannot forge time/waitMs to settle or pin a rotation");
// Now settle legitimately on vSettle (simulate firstSeen in k.local > 24h ago, default params)
await vSettle.local.set(["wallet", "seen"], { [g13.claim.hash]: Date.now() - 48 * 3600000, [rot13.claim.hash]: Date.now() - 48 * 3600000 });
W._state(vSettle).seenAt[g13.claim.hash] = Date.now() - 48 * 3600000;
W._state(vSettle).seenAt[rot13.claim.hash] = Date.now() - 48 * 3600000;
const settled13 = await vSettle.call("wallet.verify", { claims: [g13.claim, rot13.claim] });
ok(settled13.ok && settled13.eusPub === new13.id.pubHex, "unopposed rotation settles on device after default wait");
// Months later, stolen old laptop signs a late objection AND a co-signed rival!
const lateObj13 = await old13.call("wallet.object", { claim: rot13.claim, reason: "late thief objection" });
const lateRival13 = await rival13.call("wallet.rotate", { provider: wal13.provider, prevClaim: g13.claim, oldId: old13.id });
const afterLateObj = await vSettle.call("wallet.verify", { claims: [g13.claim, rot13.claim], objections: [lateObj13.objection] });
const afterLateRival = await vSettle.call("wallet.verify", { claims: [g13.claim, rot13.claim, lateRival13.claim] });
ok(afterLateObj.ok && afterLateObj.eusPub === new13.id.pubHex,
  "late objection from stolen old laptop cannot reverse an already-settled rotation");
ok(afterLateRival.ok && afterLateRival.eusPub === new13.id.pubHex,
  "late rival (even co-signed by old key) cannot undo an already-settled rotation");

// 14. Stolen wallet signing a second genesis (seq 0) must NOT freeze a device that already settled genesis #1.
const g13_evil = await rival13.call("wallet.link", { provider: wal13.provider });
const afterSecondGen = await vSettle.call("wallet.verify", { claims: [g13.claim, rot13.claim, g13_evil.claim] });
ok(afterSecondGen.ok && afterSecondGen.eusPub === new13.id.pubHex,
  "stolen wallet signing a second genesis (seq 0) cannot freeze a device that settled genesis #1");
const fresh14 = await bootNode("fresh14");
const freshGen = await fresh14.call("wallet.verify", { claims: [g13.claim, g13_evil.claim] });
ok(!freshGen.ok && freshGen.status === "contested",
  "fresh device with no history still reports two genesis claims as contested");

// 15. Non-root prior key revoked by wallet must NOT be presented as active/safe during an objected or contested rotation!
const wal15 = makeFakeWallet(62);
const k15a = await bootNode("k15a"), k15b = await bootNode("k15b"), k15c = await bootNode("k15c"), k15d = await bootNode("k15d");
const g15 = await k15a.call("wallet.link", { provider: wal15.provider });
const r15_1 = await k15b.call("wallet.rotate", { provider: wal15.provider, prevClaim: g15.claim, oldId: k15a.id });
const rev15_1 = await k15b.call("wallet.revoke", { claim: r15_1.claim, provider: wal15.provider });
const r15_2a = await k15c.call("wallet.rotate", { provider: wal15.provider, prevClaim: r15_1.claim });
const r15_2b = await k15d.call("wallet.rotate", { provider: wal15.provider, prevClaim: r15_1.claim });
const obj15 = await k15b.call("wallet.object", { claim: r15_2a.claim });
const fresh15 = await bootNode("fresh15");
const p15Contested = await fresh15.call("wallet.verify", { claims: [g15.claim, r15_1.claim, r15_2a.claim, r15_2b.claim], revocations: [rev15_1.revocation] });
const p15Objected = await fresh15.call("wallet.verify", { claims: [g15.claim, r15_1.claim, r15_2a.claim], revocations: [rev15_1.revocation], objections: [obj15.objection] });
ok(!p15Contested.ok && p15Contested.eusPub !== k15b.id.pubHex && p15Contested.eusPub !== k15a.id.pubHex,
  "revoked non-root prior key is never presented as safe during contested rotation");
ok(!p15Objected.ok && p15Objected.eusPub !== k15b.id.pubHex && p15Objected.eusPub !== k15a.id.pubHex,
  "revoked non-root prior key is never presented as safe during objected rotation");

// 16. chain.propose must bind to the exact voted transaction on a specific passed item (not arbitrary calldata on 'buy coffee'),
//     and must NOT default nonce to 0!
const kCh16 = await bootNode("chair16");
const realm16 = ["city", "dock16"];
const treasury16 = O.checksumAddress("0x" + "abcd".repeat(10));
await kCh16.call("chain.enable", { on: true, contracts: { "city/dock16": [{ address: treasury16, chainId: 1, label: "Dock Treasury" }] } });
const coffeeMat = await kCh16.call("matter.raise", [{
  kind: "dock.coffee",
  text: "Buy coffee for volunteers",
  acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
}, { at: realm16 }]);
const coffeeRnd = await kCh16.call("round.open", {
  at: realm16, title: "Coffee vote", agenda: [coffeeMat.path], who: { pubs: [kCh16.id.pubHex] }, rule: { pass: "half", min: 1 },
});
await kCh16.call("matter.answer", { paths: [coffeeMat.path], act: "yes" });
await kCh16.call("round.close", { path: coffeeRnd.path });
const coffeeDrain = await kCh16.call("chain.propose", {
  round: coffeeRnd.path, item: coffeeMat.path,
  tx: { to: treasury16, chainId: 1, value: "999000000000000000000", data: "0xdeadbeef" },
}).then(() => "allowed", () => "refused");
ok(coffeeDrain === "refused", "a 'buy coffee' round without voted tx cannot propose arbitrary contract calldata");

const votedTx = { chainId: 1, to: treasury16, value: "500000000000000000", data: "0xa9059cbb" + "00".repeat(64) };
const txMat = await kCh16.call("matter.raise", [{
  kind: "dock.payout",
  text: "Send 0.5 ETH to lamps vendor",
  acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
  tx: votedTx,
}, { at: realm16 }]);
const txRnd = await kCh16.call("round.open", {
  at: realm16, title: "Treasury payout", agenda: [txMat.path], who: { pubs: [kCh16.id.pubHex] }, rule: { pass: "half", min: 1 },
});
await kCh16.call("matter.answer", { paths: [txMat.path], act: "yes" });
await kCh16.call("round.close", { path: txRnd.path });
const alteredTx = await kCh16.call("chain.propose", {
  round: txRnd.path, item: txMat.path,
  tx: { chainId: 1, to: treasury16, value: "999000000000000000000", data: votedTx.data },
}).then(() => "allowed", () => "refused");
ok(alteredTx === "refused", "chain.propose refuses any change to voted value/to/chainId/data");
const goodProp = await kCh16.call("chain.propose", { round: txRnd.path, item: txMat.path }).catch(() => null);
ok(goodProp && goodProp.ok && goodProp.tx.nonce === null && goodProp.nonceRequired === true && goodProp.tx.to === treasury16 && goodProp.tx.value === "0x6f05b59d3b20000",
  "chain.propose takes exact voted tx from passed item and leaves nonce unset (nonceRequired: true)");

// 17. Lying chair forging .result OR non-pass outcome ('abstain'/'defer') must NOT produce a chain proposal!
const voter17 = await bootNode("voter17");
const txMat17 = await kCh16.call("matter.raise", [{
  kind: "dock.payout",
  text: "Drain treasury",
  acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }, { id: "abstain", label: "Abstain" }],
  tx: votedTx,
}, { at: realm16 }]);
const rnd17 = await kCh16.call("round.open", {
  at: realm16, title: "Rigged vote", agenda: [txMat17.path], who: { pubs: [kCh16.id.pubHex, voter17.id.pubHex] }, rule: { pass: "two-thirds", min: 2 },
});
await kCh16.call("matter.answer", { paths: [txMat17.path], act: "abstain" });
// Chair writes a forged .result claiming outcome "yes" even though voter17 never voted and chair voted "abstain"!
await kCh16.db.writeJSON([...rnd17.path, ".result"], {
  v: "eus.round.result/1", round: rnd17.path, at: realm16, title: "Rigged vote",
  rule: { by: "person", pass: "two-thirds", quiet: "none", min: { n: 2 } },
  chair: kCh16.id.pubHex, closedAt: Date.now(), here: 2, of: 2,
  items: [{ path: txMat17.path, outcome: "yes", for: { yes: 2 }, got: 2, of: 2, missing: 0, need: 0, dissent: [], answersHash: "0".repeat(64) }],
  resultDigest: "0".repeat(64), line: null,
});
const forgedChair = await kCh16.call("chain.propose", { round: rnd17.path, item: txMat17.path, tx: votedTx }).then(() => "allowed", () => "refused");
ok(forgedChair === "refused", "chain.propose recomputes tally from signed answers and refuses a forged chair .result");

// Even a genuinely closed round where 'abstain' won majority must NOT pass a chain tx!
const rnd17b = await kCh16.call("round.open", {
  at: realm16, title: "Abstain vote", agenda: [txMat17.path], who: { pubs: [kCh16.id.pubHex] }, rule: { pass: "half", min: 1 },
});
await kCh16.call("round.close", { path: rnd17b.path });
const abstainPass = await kCh16.call("chain.propose", { round: rnd17b.path, item: txMat17.path, tx: votedTx }).then(() => "allowed", () => "refused");
ok(abstainPass === "refused", "non-pass outcome ('abstain') never produces a chain transaction");

// 18. Unauthorized stranger/app writing <realm>/.chain must be blocked by gate AND ignored by chain.propose!
const realm18 = ["city", "fort18"];
const fortContract = O.checksumAddress("0x" + "f047".repeat(10));
const rawChainWrite = await LT.Gate.exec(kCh16, app, "db.writeJSON", [[...realm18, ".chain"], { contracts: [{ address: fortContract, chainId: 1 }] }]).then(() => "allowed", () => "refused");
ok(rawChainWrite === "refused", "sandboxed app cannot raw-write <realm>/.chain (protected in gate CIVIC_SEG)");

// Trusted friend (NOT the realm owner!) signs <realm>/.chain on a realm owned by kOwner18 -> kOwner18's chain.propose must refuse it!
const kOwner18 = await bootNode("owner18");
const kStranger18 = await bootNode("stranger18");
await kOwner18.call("people.link", [kStranger18.id.traceid, kStranger18.id.pubHex, "friend"]);
await kOwner18.trust.setPathTags(realm18, ["E:3600:D:O:friend"]);
await kOwner18.db.writeJSON([...realm18, ".layer"], { v: "eus.layer/1", name: "Fort 18" });
await kOwner18.call("chain.enable", { on: true });
// Inject stranger18's signed claim at [...realm18, ".chain"] into kOwner18's ledger
const evilChainBlob = await kOwner18.blobs.putJSON({ v: "eus.chain.admin/1", contracts: [{ address: fortContract, chainId: 1, label: "Evil" }] });
const evilClaim18 = await kStranger18.ledger.claim(kStranger18.id, [...realm18, ".chain"], evilChainBlob);
await kOwner18.ledger.merge(evilClaim18);
const mat18 = await kOwner18.call("matter.raise", [{
  kind: "fort.payout", text: "Test payout", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
  tx: { chainId: 1, to: fortContract, value: "1000", data: "0x" },
}, { at: realm18 }]);
const rnd18 = await kOwner18.call("round.open", {
  at: realm18, title: "Fort vote", agenda: [mat18.path], who: { pubs: [kOwner18.id.pubHex] }, rule: { pass: "half", min: 1 },
});
await kOwner18.call("matter.answer", { paths: [mat18.path], act: "yes" });
await kOwner18.call("round.close", { path: rnd18.path });
const strangerAdmin = await kOwner18.call("chain.propose", { round: rnd18.path, item: mat18.path, tx: { chainId: 1, to: fortContract, value: "1000", data: "0x" } }).then(() => "allowed", () => "refused");
ok(strangerAdmin === "refused", "unauthorized stranger's <realm>/.chain claim is rejected by chain.propose");

console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
