// node test/wallet.mjs — comprehensive tests for core/wallet.js (wallet.* & chain.*):
//   - Software secp256k1 wallet + fake EIP-1193 & EIP-6963 provider
//   - Link (EIP-712 primary + EIP-191 fallback), human-readable statement, offline verify by stranger
//   - Wrong domain, replay (stale seq / revoked / future), expired, revoked (wallet + EUS self)
//   - New machine rotation & compaction (no growing redirect list)
//   - Stolen old EUS key (cannot forge wallet rotation; loses co-sign priority once revoked)
//   - Two conflicting rotations racing in BOTH orders: waiting window, deterministic tiebreak,
//     old-key co-sign win, bonded kin confirmation win (containing a stolen wallet key)
//   - Non-deterministic ECDSA signer (random k)
//   - EIP-1271 contract wallet marked (needsChainRead offline, verified via chain callback)
//   - Wallet-less account loss (mode: "kin") using the exact same chain mechanism
//   - Existing identities unchanged
//   - Sandbox / gate HOST_ONLY enforcement (apps cannot touch wallet providers/signing or chain.enable)
//   - QR / paste fallback (wallet.request + wallet.complete)
//   - Circle decision to chain (chain.propose): off by default, refuses non-admin contract & failed
//     round, produces unsigned EIP-1559 tx + human-readable decode + Round Table proof
//   - Real Chromium browser test with injected fake EIP-1193 / EIP-6963 provider + iframe isolation
import { readFileSync } from "fs";
import { createServer } from "http";
import { dirname, join, extname } from "path";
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

// ============================================================================================
// 1. Existing identities unchanged (no wallet linked)
// ============================================================================================
const kExisting = await bootNode("existing");
const exView = await kExisting.call("wallet.view", {});
ok(exView.eusPub === kExisting.id.pubHex && exView.delegations.length === 0 && Array.isArray(exView.whatMoves.cannotMove),
  "existing identity works unchanged with zero wallets linked");
ok(LT.BOOT_ABI >= 216, "BOOT_ABI is set");

// ============================================================================================
// 2. Delegation (EIP-712 + human-readable prompt) & offline verification by a stranger
// ============================================================================================
const walletA = makeFakeWallet(11);
const kA1 = await bootNode("alice-m1");
const kStranger = await bootNode("stranger");

const link1 = await kA1.call("wallet.link", { provider: walletA.provider });
ok(link1.ok && link1.claim.address === walletA.address && link1.claim.eusPub === kA1.id.pubHex && link1.claim.sigType === "eip712",
  "wallet.link creates EIP-712 delegation + EUS counter-signature");
ok(walletA.seenPrompts.length === 1 && walletA.seenPrompts[0].statement.includes(walletA.address) && walletA.seenPrompts[0].statement.includes(kA1.id.pubHex),
  "wallet popup receives human-readable statement naming address A and EUS key K");
ok(walletA.seenPrompts[0].domain.chainId === undefined && walletA.seenPrompts[0].domain.verifyingContract === undefined,
  "EIP-712 domain is chain-independent");

// Stranger verifies 100% offline (zero shared ledger / zero network!)
const vStranger = await kStranger.call("wallet.verify", { claim: link1.claim });
ok(vStranger.ok && vStranger.kind === "eoa" && vStranger.offlineVerified === true && vStranger.needsChainRead === false && vStranger.address === walletA.address && vStranger.body.eusPub === kA1.id.pubHex,
  "stranger verifies wallet delegation 100% offline");

// ============================================================================================
// 3. EIP-191 fallback when wallet lacks eth_signTypedData_v4
// ============================================================================================
const wallet191 = makeFakeWallet(12, { noTypedData: true });
const link191 = await kA1.call("wallet.link", { provider: wallet191.provider });
ok(link191.ok && link191.claim.sigType === "eip191", "wallet.link falls back cleanly to EIP-191 personal_sign");
const v191 = await kStranger.call("wallet.verify", { claim: link191.claim });
ok(v191.ok && v191.sigType === "eip191" && v191.offlineVerified === true, "EIP-191 fallback claim verifies offline");

// ============================================================================================
// 4. Wrong domain, tampered EUS key, expired, replay, revoked (wallet & EUS self)
// ============================================================================================
// 4a. Wrong domain in claim metadata
const wrongDomainMeta = Object.assign({}, link1.claim, { domain: { name: "Evil Site", version: "1", salt: link1.claim.domain.salt } });
const vWrongDom1 = await kStranger.call("wallet.verify", { claim: wrongDomainMeta });
ok(!vWrongDom1.ok && /wrong domain/i.test(vWrongDom1.why), "wrong domain metadata rejected");

// 4b. Signed under wrong EIP-712 domain (phishing site trying to reuse a signature with chainId: 1)
const tdEvil = await W.buildDelegationTypedData(link1.claim);
tdEvil.domain = { name: "EUS Identity Delegation", version: "1", chainId: 1, salt: tdEvil.domain.salt };
tdEvil.types.EIP712Domain = [
  { name: "name", type: "string" }, { name: "version", type: "string" },
  { name: "chainId", type: "uint256" }, { name: "salt", type: "bytes32" },
];
const evilSig = await O.signTypedData(walletA.secret, tdEvil);
const evilClaim = Object.assign({}, link1.claim, { walletSig: evilSig });
const vWrongDom2 = await kStranger.call("wallet.verify", { claim: evilClaim });
ok(!vWrongDom2.ok, "signature produced under wrong EIP-712 domain rejected");

// 4c. Expired delegation
const expReq = await kA1.call("wallet.request", { address: walletA.address, issued: Date.now() - 10000, expires: Date.now() - 1000 });
const expSig = await O.signTypedData(walletA.secret, expReq.typedData);
let expThrown = false;
try { await kA1.call("wallet.complete", { request: expReq, signature: expSig, sigType: "eip712" }); } catch { expThrown = true; }
ok(expThrown, "wallet.complete rejects already-expired delegation");
const vExpired = await kStranger.call("wallet.verify", { claim: link1.claim, at: link1.claim.expires + 1000 });
ok(!vExpired.ok && vExpired.expired === true, "expired delegation rejected at future time");

// 4d. Revocation (wallet-signed) & replay of revoked claim
const revRes = await kA1.call("wallet.revoke", { address: walletA.address, claim: link1.claim, provider: walletA.provider });
ok(revRes.ok && revRes.verified.by === "wallet", "wallet-signed revocation succeeds");
const vRevoked = await kStranger.call("wallet.verify", { claims: [link1.claim], revocations: [revRes.revocation] });
ok(!vRevoked.ok && vRevoked.status === "revoked", "revoked delegation rejected and cannot be replayed");

// 4e. Self-revocation by EUS key (without hardware wallet)
const selfRev = await kA1.call("wallet.revoke", { claim: link191.claim, by: "eus" });
ok(selfRev.ok && selfRev.verified.by === "eus", "EUS key self-revocation succeeds without wallet");
const vSelfRev = await kStranger.call("wallet.verify", { claims: [link191.claim], revocations: [selfRev.revocation] });
ok(!vSelfRev.ok && vSelfRev.status === "revoked", "self-revoked delegation rejected offline");

/** Create a real dual-signed core/bond.js { genesis, base } proof between two EUS identities. */
async function makeBondProof(id1, id2, days = 45, daysAgo = 5) {
  const Bond = LT.Bond;
  const [a, b] = id1.pubHex < id2.pubHex ? [id1, id2] : [id2, id1];
  const eid = await Bond.edgeId(a.pubHex, b.pubHex);
  const now = Date.now();
  const baseDay = Bond.utcDay(now) - daysAgo;
  const genDay = baseDay - days;
  const genCore = { v: 1, edge: eid, a: a.pubHex, b: b.pubHex, day: genDay, ts: now - (days + daysAgo) * Bond.DAY_MS };
  const gMsg = Bond.genesisPayload(genCore);
  const genesis = Object.assign({}, genCore, {
    sigA: LT.U.hex(await a.sign(gMsg)),
    sigB: LT.U.hex(await b.sign(gMsg)),
  });
  const baseCore = { v: 1, edge: eid, day: baseDay, n: days, net: 0, cut: {} };
  const bMsg = Bond.basePayload(baseCore);
  const base = Object.assign({}, baseCore, {
    sigA: LT.U.hex(await a.sign(bMsg)),
    sigB: LT.U.hex(await b.sign(bMsg)),
  });
  return { genesis, base };
}

// ============================================================================================
// 5. New machine rotation (K1 -> K2 -> K3), partial history check, local firstSeen wait, compaction
// ============================================================================================
const walletB = makeFakeWallet(22);
const kB1 = await bootNode("bob-m1");
const kB2 = await bootNode("bob-m2");
const kB3 = await bootNode("bob-m3");

const bLink1 = await kB1.call("wallet.link", { provider: walletB.provider });
// Voluntary co-signed rotations settle immediately once linked
const bRot2 = await kB2.call("wallet.rotate", { provider: walletB.provider, prevClaim: bLink1.claim, oldId: kB1.id });
const bRot3 = await kB3.call("wallet.rotate", { provider: walletB.provider, prevClaim: bRot2.claim, oldId: kB2.id });
ok(bRot2.ok && bRot2.claim.seq === 1 && bRot2.claim.prev === bLink1.claim.hash && bRot2.claim.oldPub === kB1.id.pubHex,
  "new machine K2 rotates from K1 naming previous statement hash");
ok(bRot3.ok && bRot3.claim.seq === 2 && bRot3.claim.prev === bRot2.claim.hash && bRot3.claim.oldPub === kB2.id.pubHex,
  "third machine K3 rotates from K2");

// Partial history (missing genesis) is flagged explicitly and never presented as settled!
const vPartial = await kStranger.call("wallet.verify", { claims: [bRot3.claim] });
ok(!vPartial.ok && vPartial.status === "pending_predecessor" && vPartial.partialHistory === true && vPartial.missingPrev === bRot2.claim.hash,
  "partial history (missing predecessor) is flagged pending_predecessor and never settled");

// Full linked chain settles immediately (co-signed); stale seq replay ignored!
const vChain = await kStranger.call("wallet.verify", { claims: [bLink1.claim, bRot3.claim, bRot2.claim] });
ok(vChain.ok && vChain.eusPub === kB3.id.pubHex && vChain.seq === 2 && vChain.resolvedBy === "old-key-cosign",
  "stranger follows linked co-signed chain to latest key K3; stale seq replay ignored");

// Verify compaction in on-tree storage: only 1 claim path written under kB3's wallet tree (no growing redirect list!)
const b3View = await kB3.call("wallet.view", { address: walletB.address });
const storedPaths = [];
await kB3.ledger.each(["key", kB3.id.traceid, kB3.id.pubHex, "wallet"], (c) => storedPaths.push(c.path));
ok(b3View.delegations.length === 1 && b3View.delegations[0].status === "pending_predecessor" && storedPaths.length === 1,
  "compacted on-tree storage writes only 1 latest statement path and reports partial history honestly");

// Wallet-only rotation waits from local firstSeen, settles after waitMs if unopposed, or locks on old-key objection
const kB4 = await bootNode("bob-m4-solo");
const bSolo = await kB4.call("wallet.rotate", { provider: walletB.provider, prevClaim: bRot3.claim });
const seenT = Date.now();
const vSoloWait = await kStranger.call("wallet.verify", { claims: [bLink1.claim, bRot2.claim, bRot3.claim, bSolo.claim], seenNow: seenT, at: seenT + 1000, waitMs: 60000 });
ok(!vSoloWait.ok && vSoloWait.status === "waiting" && vSoloWait.eusPub === kB3.id.pubHex,
  "unopposed wallet-only rotation stays on prior key during local firstSeen wait");
const vSoloDone = await kStranger.call("wallet.verify", { claims: [bLink1.claim, bRot2.claim, bRot3.claim, bSolo.claim], at: seenT + 120000, waitMs: 60000 });
ok(vSoloDone.ok && vSoloDone.eusPub === kB4.id.pubHex && vSoloDone.resolvedBy === "wait-elapsed",
  "unopposed wallet-only rotation settles once local firstSeen wait elapses");
const objB3 = await kB3.call("wallet.object", { claim: bSolo.claim, reason: "wallet stolen" });
const vSoloObj = await kStranger.call("wallet.verify", { claims: [bLink1.claim, bRot2.claim, bRot3.claim, bSolo.claim], objections: [objB3.objection], at: seenT + 120000, waitMs: 60000 });
ok(!vSoloObj.ok && vSoloObj.status === "objected" && vSoloObj.eusPub === kB3.id.pubHex,
  "old-key objection blocks wallet-only rotation even after waiting window elapses");

// ============================================================================================
// 6. Stolen old EUS key attack: cannot move identity; loses co-sign priority once revoked
// ============================================================================================
const kAttacker = await bootNode("attacker");
const fakeReq = await kAttacker.call("wallet.request", { address: walletB.address, prev: bRot3.claim.hash, oldPub: kB3.id.pubHex, seq: 3 });
// Attacker only stole kB3 (old EUS key) + uses their own wrong secp256k1 key
const evilWallet = makeFakeWallet(99);
const badSig = await O.signTypedData(evilWallet.secret, fakeReq.typedData);
let stolenRejected = false;
try {
  await kAttacker.call("wallet.complete", { request: fakeReq, signature: badSig, sigType: "eip712", oldId: kB3.id });
} catch { stolenRejected = true; }
ok(stolenRejected, "stolen old EUS key alone CANNOT forge a wallet rotation");

// ============================================================================================
// 7. Two conflicting rotations racing with the SAME predecessor in BOTH orders!
// ============================================================================================
const walletC = makeFakeWallet(33);
const kC1 = await bootNode("carol-m1");
const kC2a = await bootNode("carol-m2a");
const kC2b = await bootNode("carol-m2b");
const kKin1 = await bootNode("kin1");
const kKin2 = await bootNode("kin2");
const kKin3 = await bootNode("kin3");

const cLink1 = await kC1.call("wallet.link", { provider: walletC.provider });
const t0 = Date.now();
const raceA = await kC2a.call("wallet.rotate", { provider: walletC.provider, prevClaim: cLink1.claim, issued: t0 + 100 });
const raceB = await kC2b.call("wallet.rotate", { provider: walletC.provider, prevClaim: cLink1.claim, issued: t0 + 200 });

// 7a. Inside waiting window -> contested in BOTH arrival orders, active stays on prior key!
const resAB_wait = await kStranger.call("wallet.verify", { claims: [cLink1.claim, raceA.claim, raceB.claim], at: t0 + 1000, waitMs: 60000 });
const resBA_wait = await kStranger.call("wallet.verify", { claims: [cLink1.claim, raceB.claim, raceA.claim], at: t0 + 1000, waitMs: 60000 });
ok(!resAB_wait.ok && resAB_wait.status === "contested" && resAB_wait.eusPub === kC1.id.pubHex
  && !resBA_wait.ok && resBA_wait.status === "contested" && resBA_wait.eusPub === kC1.id.pubHex,
  "two racing rotations stay contested during waiting window in both orders (stays on prior key)");

// 7b. Even AFTER waiting window -> NO clock/hash tie-break; stays contested on prior key in BOTH orders!
const resAB_after = await kStranger.call("wallet.verify", { claims: [cLink1.claim, raceA.claim, raceB.claim], at: t0 + 10 * 86400000, waitMs: 60000 });
const resBA_after = await kStranger.call("wallet.verify", { claims: [cLink1.claim, raceB.claim, raceA.claim], at: t0 + 10 * 86400000, waitMs: 60000 });
ok(!resAB_after.ok && resAB_after.status === "contested" && resAB_after.eusPub === kC1.id.pubHex
  && !resBA_after.ok && resBA_after.status === "contested" && resBA_after.eusPub === kC1.id.pubHex,
  "rival rotations without co-sign or kin majority stay contested on prior key (no clock/hash tie-break)");

// 7c. Old key co-signs raceB (with linked predecessor cLink1) -> raceB wins immediately in BOTH orders!
const raceBCosigned = await kC2b.call("wallet.rotate", { provider: walletC.provider, prevClaim: cLink1.claim, issued: t0 + 250, oldId: kC1.id });
const resCosignAB = await kStranger.call("wallet.verify", { claims: [cLink1.claim, raceA.claim, raceBCosigned.claim], at: t0 + 1000, waitMs: 60000 });
const resCosignBA = await kStranger.call("wallet.verify", { claims: [cLink1.claim, raceBCosigned.claim, raceA.claim], at: t0 + 1000, waitMs: 60000 });
ok(resCosignAB.ok && resCosignBA.ok && resCosignAB.eusPub === kC2b.id.pubHex && resCosignBA.eusPub === kC2b.id.pubHex && resCosignAB.resolvedBy === "old-key-cosign",
  "still-valid old key co-sign resolves linked race immediately in both orders");

// 7d. Wallet revokes old key kC1 -> stolen kC1's co-sign NO LONGER gives priority!
const revOldC1 = await kC1.call("wallet.revoke", { claim: cLink1.claim, provider: walletC.provider });
const resAfterRevOld = await kStranger.call("wallet.verify", { claims: [cLink1.claim, raceA.claim, raceBCosigned.claim], revocations: [revOldC1.revocation], at: t0 + 1000, waitMs: 60000 });
ok(!resAfterRevOld.ok && resAfterRevOld.status === "contested",
  "revoking old key strips stolen old key's co-sign priority");

// 7e. Stolen wallet key contained by pre-loss ripe bonded kin majority (2/3 of kC1's proven kin confirm raceB -> raceB wins in BOTH orders!)
const cBonds = [
  await makeBondProof(kC1.id, kKin1.id, 45, 3),
  await makeBondProof(kC1.id, kKin2.id, 60, 2),
  await makeBondProof(kC1.id, kKin3.id, 50, 4),
];
const kinConfB1 = await kKin1.call("wallet.confirm", { claim: raceB.claim });
const kinConfB2 = await kKin2.call("wallet.confirm", { claim: raceB.claim });
const resKinAB = await kStranger.call("wallet.verify", {
  claims: [cLink1.claim, raceA.claim, raceB.claim],
  kinConfirmations: [kinConfB1.confirmation, kinConfB2.confirmation],
  bondEvidence: cBonds,
  at: t0 + 1000,
  waitMs: 60000,
});
const resKinBA = await kStranger.call("wallet.verify", {
  claims: [cLink1.claim, raceB.claim, raceA.claim],
  kinConfirmations: [kinConfB1.confirmation, kinConfB2.confirmation],
  bondEvidence: cBonds,
  at: t0 + 1000,
  waitMs: 60000,
});
ok(resKinAB.ok && resKinBA.ok && resKinAB.eusPub === kC2b.id.pubHex && resKinBA.eusPub === kC2b.id.pubHex && resKinAB.resolvedBy === "kin-majority",
  "pre-loss ripe bonded kin majority resolves contested rotation in both orders (contains stolen wallet key)");

// ============================================================================================
// 8. Non-deterministic ECDSA signer (random k per signature)
// ============================================================================================
const walletND = makeFakeWallet(44, { nonDeterministic: true });
const ndReq = await kA1.call("wallet.request", { address: walletND.address, issued: Date.now(), nonce: "a1b2c3d4e5f60718a1b2c3d4e5f60718" });
const ndSig1 = await walletND.provider.request({ method: "eth_signTypedData_v4", params: [walletND.address, JSON.stringify(ndReq.typedData)] });
const ndSig2 = await walletND.provider.request({ method: "eth_signTypedData_v4", params: [walletND.address, JSON.stringify(ndReq.typedData)] });
ok(ndSig1 !== ndSig2, "non-deterministic signer actually produces different signature bytes on identical input");
const ndDone1 = await kA1.call("wallet.complete", { request: ndReq, signature: ndSig1, sigType: "eip712" });
const ndDone2 = await kA1.call("wallet.complete", { request: ndReq, signature: ndSig2, sigType: "eip712" });
const vNd1 = await kStranger.call("wallet.verify", { claim: ndDone1.claim });
const vNd2 = await kStranger.call("wallet.verify", { claim: ndDone2.claim });
ok(vNd1.ok && vNd2.ok && ndDone1.claim.hash === ndDone2.claim.hash,
  "non-deterministic signer claims verify offline and share identical statementHash");

// ============================================================================================
// 9. EIP-1271 contract wallet: flagged offline, verified only with explicit chain check
// ============================================================================================
const safeAddr = O.checksumAddress("0x" + "5afe".repeat(10));
const safeReq = await kA1.call("wallet.request", { address: safeAddr });
const fakeContractSig = "0x" + "11".repeat(65) + "22".repeat(65); // multi-sig blob, NOT an EOA sig
const safeDone = await kA1.call("wallet.complete", { request: safeReq, signature: fakeContractSig, sigType: "erc1271", walletKind: "contract" });
ok(safeDone.ok && safeDone.verification.kind === "erc1271" && safeDone.verification.needsChainRead === true && safeDone.verification.offlineVerified === false,
  "EIP-1271 contract wallet claim stored and clearly marked as needing chain read");

const vSafeOffline = await kStranger.call("wallet.verify", { claim: safeDone.claim });
ok(!vSafeOffline.ok && vSafeOffline.kind === "erc1271" && vSafeOffline.offlineVerified === false && vSafeOffline.needsChainRead === true && /^0x[0-9a-f]{64}$/.test(vSafeOffline.digest),
  "offline verification refuses to pretend EIP-1271 is verified offline and returns exact digest");

const vSafeChain = await kStranger.call("wallet.verify", {
  claim: safeDone.claim,
  check1271: async (addr, digest, sig) => (addr === safeAddr && sig === fakeContractSig && digest === vSafeOffline.digest ? "0x1626ba7e" : "0x00000000"),
});
ok(vSafeChain.ok && vSafeChain.kind === "erc1271" && vSafeChain.verifiedVia === "chain" && vSafeChain.offlineVerified === false,
  "EIP-1271 verifies when explicit on-chain isValidSignature returns 0x1626ba7e and stays marked erc1271");

// ============================================================================================
// 10. Wallet-less account loss (mode: "kin") reusing the exact same chain mechanism
// ============================================================================================
const kLostOld = await bootNode("lost-old");
const kLostNew = await bootNode("lost-new");
const kinRot = await kLostNew.call("wallet.rotate", { mode: "kin", oldPub: kLostOld.id.pubHex });
ok(kinRot.ok && kinRot.claim.mode === "kin" && kinRot.claim.oldPub === kLostOld.id.pubHex && kinRot.claim.eusPub === kLostNew.id.pubHex,
  "wallet-less account loss creates rotation claim with the exact same chain schema");

const vKinUnknown = await kStranger.call("wallet.verify", { claims: [kinRot.claim] });
ok(!vKinUnknown.ok && vKinUnknown.status === "pending_kin_unknown" && vKinUnknown.kinKnown === false,
  "wallet-less loss without pre-loss bond evidence reports pending_kin_unknown");

const lostBonds = [
  await makeBondProof(kLostOld.id, kKin1.id, 45, 5),
  await makeBondProof(kLostOld.id, kKin2.id, 55, 5),
  await makeBondProof(kLostOld.id, kKin3.id, 42, 5),
];
const vKinPending = await kStranger.call("wallet.verify", { claims: [kinRot.claim], bondEvidence: lostBonds });
ok(!vKinPending.ok && vKinPending.status === "pending_kin" && vKinPending.kinKnown === true,
  "wallet-less loss stays pending_kin before pre-loss bonded kin majority confirms");

const kc1 = await kKin1.call("wallet.confirm", { claim: kinRot.claim });
const kc2 = await kKin2.call("wallet.confirm", { claim: kinRot.claim });
const vKinDone = await kStranger.call("wallet.verify", {
  claims: [kinRot.claim],
  kinConfirmations: [kc1.confirmation, kc2.confirmation],
  bondEvidence: lostBonds,
});
ok(vKinDone.ok && vKinDone.status === "active" && vKinDone.eusPub === kLostNew.id.pubHex && vKinDone.kinCount === 2,
  "wallet-less account loss activates once pre-loss bonded kin majority confirms");

// ============================================================================================
// 11. Gate HOST_ONLY isolation: sandboxed apps CANNOT call wallet signing / providers / confirm / object / chain.enable
// ============================================================================================
const guestApp = { path: ["hub", "third", "untrusted"], key: "hub/third/untrusted", name: "untrusted" };
const blockedCalls = [];
for (const ref of ["wallet.providers", "wallet.link", "wallet.rotate", "wallet.revoke", "wallet.request", "wallet.complete", "wallet.confirm", "wallet.object", "wallet.bondEvidence", "chain.enable"]) {
  const err = await LT.Gate.exec(kA1, guestApp, "call", [ref, {}]).then(() => null, (e) => e);
  if (err) blockedCalls.push(ref);
}
ok(blockedCalls.length === 10, "gate HOST_ONLY blocks all 10 host-only wallet/chain methods from sandboxed apps");
const guestView = await LT.Gate.exec(kA1, guestApp, "call", ["wallet.view", {}]);
ok(guestView && guestView.eusPub === kA1.id.pubHex, "sandboxed app can still call read-only wallet.view");

// ============================================================================================
// 12. Circle decision to chain (chain.propose): off by default, admin-checked, unsigned EIP-1559
// ============================================================================================
const kChair = await bootNode("chair");
const realm = ["city", "harbour"];
const treasury = O.checksumAddress("0x" + "1234".repeat(10));
const outsider = O.checksumAddress("0x" + "9999".repeat(10));

// Open, vote, and close a real Round Table via core/matter.js + core/round.js (matter carries exact voted tx!)
const harbourTx = { chainId: 1, to: treasury, value: "500000000000000000", data: "0xa9059cbb" + "00".repeat(64) };
const mRes = await kChair.call("matter.raise", [{
  kind: "harbour.payout",
  text: "Approve 0.5 ETH payout for dock lamps",
  acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
  tx: harbourTx,
}, { at: realm }]);
const mOutsider = await kChair.call("matter.raise", [{
  kind: "harbour.outsider",
  text: "Attempt call to unadministered contract",
  acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
  tx: { chainId: 1, to: outsider, value: "500000000000000000", data: "0x" },
}, { at: realm }]);
// Use a Merkle-committed voter roster (snapshot: true) to exercise round.proof / round.verifyProof!
const opened = await kChair.call("round.open", {
  at: realm,
  title: "Harbour Treasury #1",
  agenda: [mRes.path, mOutsider.path],
  who: { pubs: [kChair.id.pubHex], snapshot: true },
  rule: { pass: "half", min: 1 },
});
await kChair.call("matter.answer", { paths: [mRes.path, mOutsider.path], act: "yes", note: "Approved" });

// 12a. Off by default!
let offErr = "";
try { await kChair.call("chain.propose", { round: opened.path, item: mRes.path }); }
catch (e) { offErr = String(e.message || e); }
ok(/off by default/i.test(offErr), "chain.propose is OFF by default behind explicit local setting");

// 12b. Enable explicitly & register treasury via realm owner's <realm>/.chain (chain.setContracts)
await kChair.db.writeJSON([...realm, ".layer"], { v: "eus.layer/1", name: "Harbour" });
await kChair.call("chain.enable", { on: true });
await kChair.call("chain.setContracts", { at: realm, contracts: [{ address: treasury, chainId: 1, label: "Harbour Treasury" }] });

// 12c. Refuses open (unclosed) round!
let openErr = "";
try { await kChair.call("chain.propose", { round: opened.path, item: mRes.path }); }
catch (e) { openErr = String(e.message || e); }
ok(/not closed/i.test(openErr), "chain.propose refuses unclosed round");

// Close the round (passes with 1/1 yes)
await kChair.call("round.close", { path: opened.path });

// 12d. Refuses contract NOT administered by the circle (even if voted on)!
let nonAdminErr = "";
try { await kChair.call("chain.propose", { round: opened.path, item: mOutsider.path }); }
catch (e) { nonAdminErr = String(e.message || e); }
ok(/does not administer/i.test(nonAdminErr), "chain.propose refuses contracts not administered by the circle");

// 12e. Produces unsigned EIP-1559 package strictly from voted matter.tx + recomputed tally + Merkle roster proof!
const propNoNonce = await kChair.call("chain.propose", { round: opened.path, item: mRes.path });
ok(propNoNonce.ok && propNoNonce.tx.nonce === null && propNoNonce.nonceRequired === true
  && propNoNonce.proof.tallyVerifiedFromSignedAnswers === true && propNoNonce.proof.rosterVerified === true,
  "chain.propose leaves nonce unset (nonceRequired: true) and verifies Merkle voter roster proof");

const prop = await kChair.call("chain.propose", {
  round: opened.path,
  item: mRes.path,
  tx: {
    nonce: 7,
    gasLimit: "120000",
    maxPriorityFeePerGas: "2000000000",
    maxFeePerGas: "40000000000",
  },
});
ok(prop.ok && prop.signed === false && prop.broadcast === false && prop.requiresUserSignature === true
  && prop.nonceRequired === false && prop.tx.nonce === "0x7"
  && prop.scope === "circle-administered-contract-only"
  && prop.admin.source === "realm-owner"
  && prop.tx.type === 2 && prop.tx.to === treasury && prop.tx.chainId === 1
  && prop.decoded.value === "0.5 ETH" && prop.decoded.selector === "0xa9059cbb" && prop.decoded.summary.includes("UNSIGNED")
  && prop.proof && prop.proof.resultDigest && prop.proof.passedItem && prop.proof.passedItem.outcome === "yes",
  "chain.propose builds unsigned EIP-1559 package bound to voted matter.tx + human-readable decode + Round Table proof");

// ============================================================================================
// 13. Real Chromium browser test with injected fake EIP-1193 & EIP-6963 provider + sandbox isolation
// ============================================================================================
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
const server = createServer((req, res) => {
  const rel = decodeURIComponent(String(req.url || "/").split("?")[0]).replace(/^\/+/, "") || "test/wallet-demo.html";
  if (rel.includes("..")) { res.writeHead(400); res.end(); return; }
  try {
    const body = readFileSync(join(root, rel));
    res.writeHead(200, { "content-type": MIME[extname(rel)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const browser = await chromium.launch();
const browserErrors = [];
try {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { browserErrors.push(e.message); console.error("PAGEERROR:", e.message); });

  // Inject fake EIP-1193 + EIP-6963 provider BEFORE page scripts run (top host frame only, matching real extensions)
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const secret = new Uint8Array(32).fill(77);
    secret[0] = 0x42; secret[31] = 0x19;
    let addr = "";
    const ensureAddr = () => {
      if (!addr && window.LT && window.LT.Outer) addr = window.LT.Outer.addressFromSecret(secret);
      return addr;
    };
    const fakeProvider = {
      isRabby: true,
      async request({ method, params }) {
        const O = window.LT.Outer;
        const a = ensureAddr();
        if (method === "eth_requestAccounts" || method === "eth_accounts") return [a];
        if (method === "eth_signTypedData_v4") {
          const td = typeof params[1] === "string" ? JSON.parse(params[1]) : params[1];
          return O.signTypedData(secret, td);
        }
        if (method === "personal_sign") {
          const text = window.LT.U.text(window.LT.U.unhex(String(params[0]).replace(/^0x/i, "")));
          return O.signPersonal(secret, text);
        }
        throw new Error("Unsupported: " + method);
      },
    };
    window.ethereum = fakeProvider;
    const announce = () => {
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", {
        detail: { info: { uuid: "fake-6963-uuid", name: "Fake Test Wallet", rdns: "io.test.wallet", icon: "" }, provider: fakeProvider },
      }));
    };
    window.addEventListener("eip6963:requestProvider", announce);
    setTimeout(announce, 0);
  });

  page.on("console", (m) => { if (m.type() === "error" && !/404|WebSocket/.test(m.text())) console.error("CONSOLE:", m.text()); });
  await page.goto(`http://127.0.0.1:${port}/test/wallet-demo.html`);
  try {
    await page.waitForFunction(() => window.__demoReady === true, null, { timeout: 6000 });
  } catch (e) {
    console.error("DEMO OUT:", await page.locator("#out").innerText().catch(() => ""));
    throw e;
  }

  // Verify EIP-6963 provider discovered by host
  const provText = await page.locator("#providers-out").innerText();
  ok(provText.includes("Fake Test Wallet") && provText.includes('"injectedAvailable": true'),
    "browser host discovers injected EIP-6963 / EIP-1193 provider");

  // Click Link Wallet -> verify claim offline in browser
  await page.click("#btn-link");
  await page.waitForFunction(() => document.getElementById("out").textContent.length > 0, null, { timeout: 5000 });
  const linkOut = await page.locator("#out").innerText();
  if (!await page.evaluate(() => !!(window.__lastResult && window.__lastResult.claim))) console.error("LINK OUT:", linkOut);
  const bLink = await page.evaluate(() => window.__lastResult);
  ok(bLink && bLink.ok && bLink.verification.ok && bLink.verification.offlineVerified === true,
    "browser: wallet.link signs via injected provider and verifies offline");

  // Click Rotate to New EUS Key -> verify seq=1 linked to prev hash
  await page.click("#btn-rotate");
  await page.waitForFunction(() => window.__lastResult && window.__lastResult.claim && window.__lastResult.claim.seq === 1, null, { timeout: 8000 });
  const bRot = await page.evaluate(() => window.__lastResult);
  ok(bRot.ok && bRot.claim.prev === bLink.claim.hash && bRot.claim.eusPub !== bLink.claim.eusPub,
    "browser: wallet.rotate moves delegation to new EUS key");

  // Click Revoke -> verify revoked
  await page.click("#btn-revoke");
  await page.waitForFunction(() => window.__lastResult && window.__lastResult.revocation);
  const bRev = await page.evaluate(async () => {
    const k = window.__demoKernel;
    return k.call("wallet.verify", { address: window.__lastResult.revocation.address });
  });
  ok(!bRev.ok && bRev.status === "revoked", "browser: wallet.revoke revokes active delegation");

  // Verify sandboxed iframe CANNOT see window.ethereum!
  const iframeSawWallet = await page.evaluate(() => new Promise((resolve) => {
    const fr = document.createElement("iframe");
    fr.sandbox = "allow-scripts";
    fr.srcdoc = `<script>parent.postMessage({ hasEth: typeof window.ethereum !== "undefined" }, "*");<\/script>`;
    window.addEventListener("message", (ev) => { if (ev.source === fr.contentWindow) { fr.remove(); resolve(ev.data.hasEth); } }, { once: true });
    document.body.appendChild(fr);
  }));
  ok(iframeSawWallet === false, "browser: sandboxed app iframe cannot reach injected window.ethereum");
  ok(browserErrors.length === 0, "browser: zero page errors: " + browserErrors.join(" | "));
} finally {
  await browser.close();
  server.close();
}

console.log(`wallet: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
