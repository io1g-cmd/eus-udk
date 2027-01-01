// node test/cosign.mjs — shared signing built on core/pact.js:
//   - Pact-based rules & amendments (LT.Pact.current), no custom counting/versions/freezes
//   - External hardware/wallet keys (0x... via LT.Outer.recoverPersonal) & 1,000-item 1-sig Merkle batching
//   - Standing consent as pact lines (device-bound, all-devices split, expiry, instant off)
//   - Real pkg.publish 2-of-3 maintainers: parting & meeting offline, own two devices, stolen maintainer,
//     stranger's rule, laxer rule / ground hash, late-arriving .cosign fallback, Port co-ship, 1,000 junk flood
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
const U = LT.U, O = LT.Outer, CS = LT.Cosign, P = LT.Pact;
const DAY_MS = 86400000;
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log("ok", name); }
  else { fail++; console.error("FAIL:", name); }
}
async function mustFail(fn, re, name) {
  try { await fn(); ok(false, name + " (unexpectedly succeeded)"); }
  catch (e) { const m = String((e && e.message) || e); ok(!re || re.test(m), name + (re && !re.test(m) ? " got=" + m : "")); }
}
async function bootNode(name, opts = {}) {
  const id = opts.id || await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  if (opts.deviceId) k.config = Object.assign(k.config || {}, { deviceId: opts.deviceId });
  return k;
}
async function waitUntil(fn, ms = 3000, step = 10) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await U.sleep(step); }
  return !!(await fn());
}
async function makePublicRule(signers, opts) {
  let r = await signers[0].call("cosign.rule", opts);
  for (let i = 1; i < signers.length; i++) {
    r = await signers[i].call("cosign.rule", { approveRule: r.rule, base: opts.base, at: opts.at });
  }
  for (const s of signers) await s.call("cosign.rule", { importRule: r.rule, at: opts.at });
  return r;
}
const withPath = (p, c) => Object.assign({ path: p.join("\n") }, c);
async function copyClaim(fromK, toK, p, c) {
  for (const h of [c.hash, c.meta]) { if (!h) continue; const b = await fromK.blobs.get(h); if (b) await toK.blobs.put(b); }
  await toK.ledger.merge(withPath(p, c));
}

const now = Date.now();
const pA = await bootNode("cs-parentA", { deviceId: "devA" });
const pB = await bootNode("cs-parentB", { deviceId: "devB" });

// 1. Off & invisible by default + refuses vote/ballot acts
ok(typeof CS === "object" && typeof CS.verifyDone === "function", "LT.Cosign loaded on top of core/pact.js");
ok((await pA.call("cosign.waiting")).items.length === 0, "off and invisible when no cosign pact exists");
await mustFail(() => pA.call("cosign.rule", { path: ["topic", "town"], act: "vote.ballot", keys: [pA.id.pubHex, pB.id.pubHex], min: 2 }), /round\.js|vote/i, "cosign.rule refuses vote/ballot acts");
await mustFail(() => pA.call("cosign.start", { path: ["topic", "town"], act: "poll.pick", body: { choices: ["yes", "no"] } }), /round\.js|vote/i, "cosign.start refuses ballot/choices bodies");

// 2. 2-of-2 shared signing (both orders, duplicate signer counts once, tampered body fails, wrong pact fails, expiry enforced)
const spendPath = ["bond", "child-spend"];
const spendRule = (await pA.call("cosign.rule", { path: spendPath, act: "bond.pay", keys: [pA.id.pubHex, pB.id.pubHex], min: 2, at: now })).rule;
await pB.call("cosign.rule", { importRule: spendRule, at: now });

const d1 = await pA.call("cosign.start", { path: spendPath, act: "bond.pay", body: { to: "school", amount: 50000 }, amount: 50000, at: now });
ok(d1.status === "draft" && d1.got === 1 && d1.need === 2 && !d1.done, "1-of-2 stays draft");
ok(!(await CS.verifyDone({ v: CS.DONE_V, pactId: spendRule.id, caseId: d1.draft.caseId, path: spendPath, act: "bond.pay", digest: d1.draft.digest, body: d1.draft.body, lines: d1.draft.lines }, spendRule)).ok, "1-of-2 fails verifyDone");

const sB = await pB.call("cosign.sign", { draft: d1.draft, at: now + 1000 });
ok(sB.status === "done" && sB.got === 2 && !!sB.done && (await CS.verifyDone(sB.done, spendRule)).ok, "2-of-2 completes and verifies offline via LT.Pact.decide");
const sBDup = await pB.call("cosign.sign", { draft: d1.draft, at: now + 1100 });
const dDup = await pA.call("cosign.sign", { draft: d1.draft, at: now + 1200 });
ok(dDup.status === "draft" && dDup.got === 1, "same signer signing twice counts once (pact one voice per hand)");
ok(!(await CS.verifyDone({ ...sB.done, digest: "ff".repeat(32) }, spendRule)).ok, "tampered digest fails verifyDone");
const otherRule = (await pA.call("cosign.rule", { path: ["bond", "other"], act: "bond.pay", keys: [pA.id.pubHex, pB.id.pubHex], min: 2, at: now })).rule;
ok(!(await CS.verifyDone(sB.done, otherRule)).ok, "signature from one pact cannot verify under another pact");

// Order independence: B starts, A signs
const dOrd = await pB.call("cosign.start", { path: spendPath, act: "bond.pay", body: { to: "books", amount: 30000 }, amount: 30000, at: now + 3000 });
const dOrdA = await pA.call("cosign.sign", { draft: dOrd.draft, at: now + 3500 });
ok(dOrdA.status === "done" && (await CS.verifyDone(dOrdA.done, spendRule)).ok, "signing order (B then A) produces identical valid pact outcome");

// Expiry enforced
const dExp = await pA.call("cosign.start", { path: spendPath, act: "bond.pay", body: { to: "toy", amount: 25000 }, amount: 25000, expiryMs: 60000, at: now });
await mustFail(() => pB.call("cosign.sign", { draft: dExp.draft, at: now + 120000 }), /expired/i, "expired draft cannot be signed");
ok((await pA.ledger.at([...spendPath, ".cosign"])).length === 0, "private pact never writes a public .cosign node");

// 3. Amending a pact via LT.Pact.current (removing stolen m3; 1-of-3 cannot amend; competing amendments deterministic)
{
  const teamPath = ["hub", "team-app"];
  const m1 = await bootNode("cs-m1"), m2 = await bootNode("cs-m2"), m3 = await bootNode("cs-m3");
  const r1 = (await makePublicRule([m1, m2, m3], { path: teamPath, act: "pkg.publish", keys: [m1.id.pubHex, m2.id.pubHex, m3.id.pubHex], min: 2, at: now })).rule;
  // m1 alone tries to amend to [m1] min:1 -> fails LT.Pact.current (only 1 of 2 needed)!
  const soloProp = await m1.call("cosign.rule", { path: teamPath, act: "pkg.publish", keys: [m1.id.pubHex], min: 1, prevRule: r1, at: now + 500 });
  const curAfterSolo = await P.current(r1.id, async (id) => (id === r1.id ? r1.pact : id === soloProp.rule.id ? soloProp.rule.pact : null), soloProp.rule.amendLines);
  ok(curAfterSolo === r1.id, "1-of-3 cannot amend a 2-of-3 pact via LT.Pact.current");

  // m1 + m2 amend r1 -> r2 ([m1, m2], min:2), removing stolen m3!
  const pRm = await m1.call("cosign.rule", { path: teamPath, act: "pkg.publish", keys: [m1.id.pubHex, m2.id.pubHex], min: 2, prevRule: r1, at: now + 1000 });
  const dRm = await m2.call("cosign.rule", { approveRule: pRm.rule, at: now + 1100 });
  const curAfter2 = await P.current(r1.id, async (id) => (id === r1.id ? r1.pact : id === dRm.rule.id ? dRm.rule.pact : null), dRm.rule.amendLines);
  ok(curAfter2 === dRm.rule.id, "2-of-3 amends pact via LT.Pact.current to remove stolen key m3");
  const dAfterRm = await m1.call("cosign.start", { path: teamPath, act: "pkg.publish", rule: dRm.rule, body: { version: "2.0.0" }, at: now + 2000 });
  await mustFail(() => m3.call("cosign.sign", { draft: dAfterRm.draft, rule: dRm.rule, at: now + 2100 }), /not in pact/i, "removed key m3 cannot sign under amended pact");
}

// 4. Standing consent as pact line (cap, device binding, all-devices split, EXPIRED consent, instant OFF)
{
  const capPath = ["bond", "allowance-test"];
  const sharedId = await LT.deriveIdentity(["cs-shared", "cs-shared", "cs-shared"], "shared@x");
  const dev1 = await bootNode("cs-dev1", { id: sharedId, deviceId: "phone-1" });
  const dev2 = await bootNode("cs-dev2", { id: sharedId, deviceId: "laptop-2" });
  const other = await bootNode("cs-other", { deviceId: "other-1" });
  const capRule = (await dev1.call("cosign.rule", { path: capPath, act: "bond.pay", keys: [sharedId.pubHex, other.id.pubHex], min: 2, at: now })).rule;
  await dev2.call("cosign.rule", { importRule: capRule, at: now });
  await other.call("cosign.rule", { importRule: capRule, at: now });

  await mustFail(() => dev1.call("cosign.allow", { path: capPath, act: "cosign.rule", cap: 1000, until: now + DAY_MS }), /cannot pre-approve/i, "standing consent refuses cosign.rule");
  await mustFail(() => dev1.call("cosign.allow", { path: capPath, act: "lock.rotate", cap: 1000, until: now + DAY_MS }), /cannot pre-approve/i, "standing consent refuses lock.rotate");

  // Default: bound to ONE device
  await dev1.call("cosign.allow", { path: capPath, act: "bond.pay", cap: 20000, maxTotal: 30000, maxCount: 5, until: now + DAY_MS, at: now });
  const dWrong = await other.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "cafe", amount: 5000 }, amount: 5000, at: now + 50 });
  await mustFail(() => dev2.call("cosign.sign", { draft: dWrong.draft, auto: true, at: now + 55 }), /consent|device/i, "default standing consent is bound to ONE device");

  // Explicit all-devices splits maxTotal cleanly (30000 / 2 = 15000 per device)
  const allowAll = await dev1.call("cosign.allow", { path: capPath, act: "bond.pay", cap: 20000, maxTotal: 30000, maxCount: 6, until: now + DAY_MS, scope: "all-devices", deviceIds: ["phone-1", "laptop-2"], at: now + 60 });
  await dev2.call("cosign.allow", { importAllow: allowAll.allow, at: now + 65 });
  const o1 = await other.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "a", amount: 14000 }, amount: 14000, at: now + 100 });
  const o2 = await other.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "b", amount: 14000 }, amount: 14000, at: now + 110 });
  ok((await dev1.call("cosign.sign", { draft: o1.draft, auto: true, at: now + 120 })).status === "done"
    && (await dev2.call("cosign.sign", { draft: o2.draft, auto: true, at: now + 130 })).status === "done",
    "all-devices standing consent lets two offline devices each spend up to their split share (14k + 14k <= 30k)");
  const oOver = await other.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "c", amount: 3000 }, amount: 3000, at: now + 140 });
  await mustFail(() => dev2.call("cosign.sign", { draft: oOver.draft, auto: true, at: now + 150 }), /limit/i, "offline device cannot exceed its split share");

  // Expired standing consent refused!
  const oExp = await other.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "late", amount: 500 }, amount: 500, at: now + 2 * DAY_MS });
  await mustFail(() => dev1.call("cosign.sign", { draft: oExp.draft, auto: true, at: now + 2 * DAY_MS + 10 }), /expired/i, "expired standing consent is refused");

  // Instant OFF pact line disables immediately!
  await dev1.call("cosign.allow", { path: capPath, act: "bond.pay", off: true, at: now + 200 });
  const oOff = await other.call("cosign.start", { path: capPath, act: "bond.pay", body: { to: "gum", amount: 500 }, amount: 500, at: now + 210 });
  await mustFail(() => dev1.call("cosign.sign", { draft: oOff.draft, auto: true, at: now + 220 }), /no active standing consent/i, "instant off pact line immediately disables standing consent");
}

// 5. 1,000 items signed at once with ONE external hardware/wallet signature over Merkle root -> each verifies ALONE!
{
  const pilePath = ["bond", "batch-1000"];
  const hwSec = new Uint8Array(32).fill(91);
  const hwAddr = O.addressFromSecret(hwSec);
  const prompts = [];
  const hwSigner = async (txt) => { prompts.push(txt); return O.signPersonal(hwSec, txt); };

  const pileRule = (await pA.call("cosign.rule", { path: pilePath, act: "bond.pay", keys: [pA.id.pubHex, hwAddr], min: 2, expiryMs: 30 * DAY_MS, at: now })).rule;
  const pileHost = await bootNode("cs-pile-host");
  await pileHost.call("cosign.rule", { importRule: pileRule, at: now });
  const drafts = [];
  for (let i = 0; i < 1000; i++) {
    const r = await pA.call("cosign.start", { path: pilePath, act: "bond.pay", body: { to: "u" + i, amount: 1000 + (i % 7) }, amount: 1000 + (i % 7), at: now + i });
    drafts.push(r.draft);
    CS._ingestDraft(pileHost, r.draft);
  }
  const waiting = (await pileHost.call("cosign.waiting", { forKey: hwAddr })).items;
  ok(waiting.length === 1 && waiting[0].count === 1000 && waiting[0].totalAmount > 1000000, "1,000 waiting items merge into 1 pile item");

  const t0 = performance.now();
  const signed = await pileHost.call("cosign.signPile", { ids: drafts.map((d) => d.id), address: hwAddr, signer: hwSigner, at: now + 3000 });
  const signMs = performance.now() - t0;
  ok(signed.ok && signed.count === 1000 && prompts.length === 1 && prompts[0].includes("Count: 1000") && prompts[0].includes("bond.pay"),
    `cosign.signPile signs 1,000 items with ONE hardware signature in ${signMs.toFixed(0)}ms`);

  const v0 = await CS.verifyDone(signed.completed[0], pileRule);
  const v499 = await CS.verifyDone(signed.completed[499], pileRule);
  const v999 = await CS.verifyDone(signed.completed[999], pileRule);
  ok(v0.ok && v499.ok && v999.ok, "items #0, #499, #999 from 1,000-item batch each verify ALONE via LT.Pact.decide + LT.Outer.recoverPersonal");
}

// 6. Real pkg.publish 2-of-3 maintainers: parting & meeting offline, own two devices, stolen maintainer,
//    stranger's rule, laxer rule / ground hash, late-arriving .cosign fallback, Port co-ship, 1,000 junk flood!
{
  const hubPath = ["hub", "maint-pact"];
  const mA = await bootNode("cs-mA"), mB = await bootNode("cs-mB"), mC = await bootNode("cs-mC");
  const outsider = await bootNode("cs-outsider"), stranger = await bootNode("cs-stranger");
  for (const m of [mA, mB, mC]) await outsider.call("people.link", [m.id.traceid, m.id.pubHex, "friend"]);

  // Publish v1.0 before pact
  await mA.call("pkg.publish", { path: hubPath, name: "MaintPact", version: "1.0.0", source: "container.textContent = 'v1.0';" });
  const v1Claim = (await mA.ledger.at(hubPath)).sort((a, b) => b.ts - a.ts)[0];
  await copyClaim(mA, mB, hubPath, v1Claim);
  const v1Endorse = await mB.db.endorse(hubPath, v1Claim.hash, v1Claim.meta);
  await copyClaim(mA, outsider, hubPath, v1Claim);
  await copyClaim(mB, outsider, hubPath, v1Endorse);

  // Activate 2-of-3 maintainer pact (all 3 sign active + v1 base lines)
  const mRule = (await makePublicRule([mA, mB, mC], { path: hubPath, act: "pkg.publish", keys: [mA.id.pubHex, mB.id.pubHex, mC.id.pubHex], min: 2, base: [v1Claim.hash], at: now })).rule;
  const cosignPath = [...hubPath, ".cosign"];
  const cosignClaim = (await mC.ledger.at(cosignPath)).sort((a, b) => b.ts - a.ts)[0];
  ok(!!cosignClaim, "public maintainer pact lives at <path>/.cosign");
  await copyClaim(mC, outsider, cosignPath, cosignClaim);

  // Sandboxed app blocked by gate CIVIC_SEG
  const rogueApp = { path: ["hub", "third", "untrusted"], key: "hub/third/untrusted", name: "untrusted" };
  ok(await LT.Gate.exec(outsider, rogueApp, "db.write", [cosignPath, U.utf8("{}")]).then(() => false, () => true),
    "sandboxed app cannot raw-write <path>/.cosign (gate CIVIC_SEG)");

  // Stranger's rule naming himself or real maintainers without their signatures has ZERO effect!
  await stranger.call("cosign.rule", { path: hubPath, act: "pkg.publish", keys: [stranger.id.pubHex], min: 1, at: now });
  await copyClaim(stranger, outsider, cosignPath, (await stranger.ledger.at(cosignPath))[0]);
  const forgedPact = await P.make({ about: [...hubPath, "pkg.publish"], who: [mA.id.pubHex, mB.id.pubHex], n: 1 });
  await stranger.db.writeJSON(cosignPath, { v: CS.NODE_V, entries: [{ id: forgedPact.id, pact: forgedPact.pact, activeLines: [], amendLines: [], baseLines: [] }], ts: now + 50 });
  await copyClaim(stranger, outsider, cosignPath, (await stranger.ledger.at(cosignPath)).sort((a, b) => b.ts - a.ts)[0]);
  ok((await outsider.trust.best(hubPath))?.hash === v1Claim.hash, "stranger's rule & unsigned forged pact have ZERO effect");

  // Stolen maintainer mC tries to release v2.0-rogue ALONE + also publishes a laxer 1-of-1 pact [mC]!
  const lax = await mC.call("cosign.rule", { path: hubPath, act: "pkg.publish", keys: [mC.id.pubHex], min: 1, at: now + 100 });
  await copyClaim(mC, outsider, cosignPath, (await mC.ledger.at(cosignPath)).sort((a, b) => b.ts - a.ts)[0]);
  const rogueSrc = U.utf8("container.textContent = 'ROGUE';");
  const rogueH = await mC.blobs.put(rogueSrc);
  const rogueM = await mC.blobs.putJSON({ kind: "app", name: "MaintPact", version: "2.0.0-rogue", size: rogueSrc.length });
  const rogueC = await mC.ledger.claim(mC.id, hubPath, rogueH, rogueM, now + 500);
  await copyClaim(mC, outsider, hubPath, rogueC);
  const outVers = await outsider.call("pkg.versions", { path: hubPath });
  ok((await outsider.trust.best(hubPath))?.hash === v1Claim.hash && !outVers.versions.some((v) => v.hash === rogueH) && (await outsider.call("pkg.status", { path: hubPath })).items[0].newest.version === "1.0.0",
    "stolen maintainer mC alone (even with a laxer 1-of-1 pact) CANNOT release; v1.0 stays live");

  // PARTING AND MEETING: mA and mB are completely offline, EACH independently signs v2.0, then meet in ANY order!
  const v2Src = "container.textContent = 'v2.0';";
  const v2Hash = U.hex(await U.sha256(U.utf8(v2Src)));
  const draftA = await mA.call("cosign.start", { path: hubPath, act: "pkg.publish", body: { name: "MaintPact", version: "2.0.0", srcHash: v2Hash }, at: now + 1000 });
  const draftB = await mB.call("cosign.start", { path: hubPath, act: "pkg.publish", body: { name: "MaintPact", version: "2.0.0", srcHash: v2Hash }, at: now + 1005 });
  ok(draftA.status === "draft" && draftB.status === "draft" && draftA.draft.caseId === draftB.draft.caseId,
    "parted offline maintainers open the EXACT same deterministic caseId for v2.0");
  const mergedAB = { v: CS.DONE_V, pactId: mRule.id, ruleHash: mRule.id, caseId: draftA.draft.caseId, path: hubPath, act: "pkg.publish", body: draftA.draft.body, digest: v2Hash, lines: [...draftA.draft.lines, ...draftB.draft.lines] };
  const mergedBA = { ...mergedAB, lines: [...draftB.draft.lines, ...draftA.draft.lines] };
  ok((await CS.verifyDone(mergedAB, mRule)).ok && (await CS.verifyDone(mergedBA, mRule)).ok,
    "parted offline maintainers meet in EITHER order (A+B or B+A) -> both satisfy LT.Pact.decide");

  const commitV2 = await mA.call("pkg.publish", { path: hubPath, name: "MaintPact", version: "2.0.0", source: v2Src, cosign: mergedAB });
  ok(commitV2.hash && !commitV2.pendingCosign, "pkg.publish commits v2.0 cleanly with merged offline pact lines");
  const v2Claim = (await mA.ledger.at(hubPath)).sort((a, b) => b.ts - a.ts)[0];
  await copyClaim(mA, mB, hubPath, v2Claim);
  const v2Endorse = await mB.db.endorse(hubPath, v2Claim.hash, v2Claim.meta);
  await copyClaim(mA, outsider, hubPath, v2Claim);
  await copyClaim(mB, outsider, hubPath, v2Endorse);
  ok((await outsider.call("pkg.status", { path: hubPath })).items[0].newest.version === "2.0.0",
    "outsider sees verified 2-of-3 v2.0 once both parted signatures meet");

  // Own two devices of one maintainer answering differently while apart -> open (not blamed), settling completes!
  const ownId = await LT.deriveIdentity(["cs-own2", "cs-own2", "cs-own2"], "own2@x");
  const dPhone = await bootNode("cs-own-p", { id: ownId, deviceId: "p" });
  const dLap = await bootNode("cs-own-l", { id: ownId, deviceId: "l" });
  const dRule = (await dPhone.call("cosign.rule", { path: ["bond", "own2"], act: "bond.pay", keys: [ownId.pubHex, pB.id.pubHex], min: 2, at: now })).rule;
  const c2 = await P.open(dRule.id, ["bond.pay", v2Hash]);
  const lp = await LT.Bond.signOwnLine(dPhone, P.REALM, { pact: dRule.id, of: c2.id, out: v2Hash, was: [], ts: now + 10 });
  const ll = await LT.Bond.signOwnLine(dLap, P.REALM, { pact: dRule.id, of: c2.id, out: "other", was: [], ts: now + 11 });
  const lpb = await LT.Bond.signOwnLine(pB, P.REALM, { pact: dRule.id, of: c2.id, out: v2Hash, was: [], ts: now + 12 });
  const decOpen = await P.decide(dRule.id, dRule.pact, c2, [lp, ll, lpb]);
  const lSettle = await LT.Bond.signOwnLine(dPhone, P.REALM, { pact: dRule.id, of: c2.id, out: v2Hash, was: [await P.nameOf(lp), await P.nameOf(ll)], ts: now + 13 });
  const decSettled = await P.decide(dRule.id, dRule.pact, c2, [lp, ll, lpb, lSettle]);
  ok(!decOpen.out && decOpen.open.includes(ownId.pubHex) && !decOpen.splits.length && decSettled.out === v2Hash,
    "own two devices answering differently while apart stay open (nobody blamed) and settle cleanly");

  // Late-arriving .cosign pact: rogue update falls back cleanly to v1.0 once .cosign arrives!
  const latePath = ["hub", "late-pact"];
  const lm1 = await bootNode("cs-lm1"), lm2 = await bootNode("cs-lm2"), lm3 = await bootNode("cs-lm3"), lateViewer = await bootNode("cs-lview");
  for (const m of [lm1, lm2, lm3]) await lateViewer.call("people.link", [m.id.traceid, m.id.pubHex, "friend"]);
  await lm1.call("pkg.publish", { path: latePath, name: "LateApp", version: "1.0.0", source: "container.textContent='v1';" });
  const lv1 = (await lm1.ledger.at(latePath))[0];
  await copyClaim(lm1, lm2, latePath, lv1);
  const lv1e = await lm2.db.endorse(latePath, lv1.hash, lv1.meta);
  await makePublicRule([lm1, lm2, lm3], { path: latePath, act: "pkg.publish", keys: [lm1.id.pubHex, lm2.id.pubHex, lm3.id.pubHex], min: 2, base: [lv1.hash], at: now });
  const lRogueSrc = U.utf8("container.textContent='ROGUE-LATE';");
  const lRogueH = await lm3.blobs.put(lRogueSrc);
  const lRogueM = await lm3.blobs.putJSON({ kind: "app", name: "LateApp", version: "2.0.0-rogue", size: lRogueSrc.length });
  const lRogueC = await lm3.ledger.claim(lm3.id, latePath, lRogueH, lRogueM, now + 5000);
  await copyClaim(lm1, lateViewer, latePath, lv1);
  await copyClaim(lm2, lateViewer, latePath, lv1e);
  await copyClaim(lm3, lateViewer, latePath, lRogueC);
  // Before .cosign arrives, lateViewer sees rogue v2.0-rogue in pkg.versions; once .cosign arrives, rogue disappears and v1.0 stands!
  const versBeforeLate = (await lateViewer.call("pkg.versions", { path: latePath })).versions.map((v) => v.hash);
  await copyClaim(lm1, lateViewer, [...latePath, ".cosign"], (await lm1.ledger.at([...latePath, ".cosign"]))[0]);
  const versAfterLate = (await lateViewer.call("pkg.versions", { path: latePath })).versions.map((v) => v.hash);
  const afterLate = (await lateViewer.trust.best(latePath))?.hash;
  ok(versBeforeLate.includes(lRogueH) && !versAfterLate.includes(lRogueH) && afterLate === lv1.hash,
    "update arriving before .cosign is filtered and falls back to last valid v1.0 once .cosign arrives");

  // 1,000 junk .cosign claims flood -> real pact still enforced in bounded time!
  const pKey = [...latePath, ".cosign"].join("\n");
  const junkH = await lateViewer.blobs.put(U.utf8("not-json-{{{"));
  const fakeSig = "a".repeat(128);
  for (let i = 0; i < 1000; i++) {
    const sybil = (i + 1).toString(16).padStart(64, "0");
    await lateViewer.ledger.tree.set(pKey + "\n\u0001" + sybil, { hash: junkH, meta: "", ts: now + 9000 + i, sig: fakeSig });
  }
  const tJunk0 = performance.now();
  const bestAfterJunk = await lateViewer.trust.best(latePath);
  const junkMs = performance.now() - tJunk0;
  ok(bestAfterJunk && bestAfterJunk.hash === lv1.hash && junkMs < 500,
    `1,000 junk .cosign flood: real pact still enforced in ${junkMs.toFixed(1)}ms`);

  // Cheap cosign.summary() read call
  const sum = await pA.call("cosign.summary");
  ok(typeof sum.rules === "number" && typeof sum.drafts === "number" && typeof sum.waitingPiles === "number" && typeof sum.allows === "number",
    "cosign.summary() returns counts-only object");
}

console.log(`\ncosign: ${pass} passed, ${fail} failed`);
{ // one signature over many: nobody can renumber two honest lines into "signed two things"
  const PP = LT.Pact, fa = await bootNode("cs-frame-a"), fb = await bootNode("cs-frame-b"), fp = await PP.make({ about: ["x", "pay"], who: [fa.id.pubHex, fb.id.pubHex], n: 1 }), cs = []; for (const n of ["1", "2"]) cs.push(await PP.open(fp.id, ["pay", n]));
  await fa.call("cosign.signPile", { drafts: cs.map((c, i) => ({ id: c.id, pactId: fp.id, caseId: c.id, act: "pay", digest: ["aa", "bb"][i].repeat(32), body: {}, path: ["x"], lines: [] })) });
  const honest = [...CS._state(fa).drafts.values()].flatMap((d) => d.lines), fake = JSON.parse(JSON.stringify(honest)); fake[1].lane = fake[0].lane; fake[1].seq = fake[0].seq; const r0 = await PP.decide(fp.id, fp.pact, cs[0], honest), r1 = await PP.decide(fp.id, fp.pact, cs[0], [...honest, ...fake]);
  ok(r0.out && r1.out === r0.out && !r1.splits.length, "an honest signer of a pile cannot be made to look like a liar");
}
console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
