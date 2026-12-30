// node test/bond-rule.mjs — core/rule.js universal deterministic rule evaluator + word declarations
// + adoption/refusal + game entry hook (HistoryMap-like spawn & movement rule end-to-end).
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
const R = LT.Rule, B = LT.Bond, MICRO = 1_000_000;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) return false; await sleep(20); }
  return true;
};

let clockOffsetMs = 0;
const simNow = () => Date.now() + clockOffsetMs;
LT.U.now = simNow;

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  // Keep Live active for mark/word propagation; stop background poll loop only.
  if (k.port._timer) { clearInterval(k.port._timer); k.port._timer = null; }
  k.port._running = false;
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k._bondOpts = { now: simNow };
  k._bondConfirm = async () => true;
  k.reach = async (pub) => { const p = k.p2p.byPub.get(String(pub || "").toLowerCase()); return p && p.authed ? p : null; };
  return k;
}

function link(a, b) {
  let open = true;
  const side = (to, back) => ({
    pub: to.id.pubHex, traceid: to.id.traceid, authed: true,
    send: (h, p) => {
      if (!open) return false;
      const wire = JSON.parse(JSON.stringify(h));
      const bytes = p ? new Uint8Array(p) : undefined;
      setTimeout(() => { if (open) to.p2p.onFrame(back(), wire, bytes); }, 0);
      return true;
    },
  });
  const bAtA = side(b, () => aAtB), aAtB = side(a, () => bAtA);
  a.p2p.byPub.set(b.id.pubHex, bAtA);
  b.p2p.byPub.set(a.id.pubHex, aAtB);
  const wake = () => { a.p2p.onPeer(bAtA); b.p2p.onPeer(aAtB); };
  wake();
  return {
    wake,
    drop() {
      open = false; bAtA.authed = aAtB.authed = false;
      if (a.p2p.byPub.get(b.id.pubHex) === bAtA) a.p2p.byPub.delete(b.id.pubHex);
      if (b.p2p.byPub.get(a.id.pubHex) === aAtB) b.p2p.byPub.delete(a.id.pubHex);
    },
  };
}

async function rawLine(id, realm, lane, seq, body) {
  const draft = { v: 1, by: id.pubHex, realm, lane, seq, body };
  return Object.assign(draft, { sig: LT.U.hex(await id.sign(R.linePayload(draft))) });
}
async function signWordClaim(k, rulePath, ruleHash) {
  const body = { v: 1, rule: ruleHash, path: rulePath, text: R.WORD_TEXT };
  const claim = await k.db.writeJSON(["key", k.id.traceid, k.id.pubHex, "word", ruleHash], body, { kind: "bond-word" });
  return { path: claim.path, pub: claim.pub, hash: claim.hash, meta: claim.meta || "", ts: claim.ts, sig: claim.sig, body };
}

async function main() {
  // ---- 1. Pure evaluator: all 7 check operators --------------------------------------------
  const id = await LT.deriveIdentity(["rule-pure", "r1", "r2"], "pure@x");
  const kPure = await bootNode("rule-pure-node");

  const allOpsRule = {
    v: 1,
    name: "All 7 operators",
    realm: "app/test/*",
    checks: [
      { op: "once", name: "split" },
      { op: "fixed", field: "team" },
      { op: "rising", field: "score" },
      { op: "range", field: "hp", min: 0, max: 100 },
      { op: "oneof", field: "role", values: ["scout", "medic", "builder"] },
      { op: "step", fields: ["x", "y"], max: 5, perMs: 0.1, timeField: "t" },
      { op: "near", idField: "spawnId", fields: ["x", "y"], points: { a: [0, 0], b: [100, 100] }, maxDist: 10, when: { field: "kind", eq: "spawn" } },
      { op: "step", field: "level", max: 1 },
    ],
  };
  ok(R.validateRule(allOpsRule).ok, "validateRule accepts valid 7-op rule");
  ok(!R.validateRule({ v: 1, name: "bad", realm: "*", checks: [{ op: "eval", code: "1" }] }).ok, "validateRule rejects unknown op");

  const rHash = await R.ruleHash(allOpsRule);
  const wPure = await signWordClaim(kPure, ["hub", "test", "rule"], rHash);

  // once (split)
  const o1 = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { v: 1 });
  const o2 = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { v: 2 });
  const pOnce = await R.buildProof({ rulePath: ["hub", "test", "rule"], ruleBody: allOpsRule, ruleHash: rHash, check: 0, lines: [o1, o2], word: wPure });
  ok((await R.verifyProof(pOnce)).ok, "once detects split");
  ok(!R.evalCheck(allOpsRule, 0, [o1, o1]).violated, "once passes identical body");

  // fixed is per-lane by default (safe across 2 devices / backup restore); cross-lane fixed is refused at validation.
  const f1 = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { team: "red" });
  const f2Same = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { team: "blue" });
  const f2Diff = await rawLine(kPure.id, "app/test/s1", "bbbbbbbb2222", 1, { team: "blue" });
  const fOk = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { team: "red" });
  ok(R.evalCheck(allOpsRule, 1, [f1, f2Same]).violated, "fixed detects field change within same lane");
  ok(!R.evalCheck(allOpsRule, 1, [f1, f2Diff]).violated, "fixed does not collide across different lanes (2 devices / restore safe)");
  ok(!R.evalCheck(allOpsRule, 1, [f1, fOk]).violated, "fixed allows unchanged field in same lane");
  ok(!R.validateRule({ v: 1, name: "bad", realm: "app/*", checks: [{ op: "fixed", field: "team", scope: "realm" }] }).ok,
    "validateRule refuses unsafe cross-lane fixed");

  // rising
  const r1 = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { score: 50 });
  const r2 = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 5, { score: 40 });
  const rOk = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 5, { score: 55 });
  ok(R.evalCheck(allOpsRule, 2, [r1, r2]).violated, "rising detects lower value at higher seq");
  ok(!R.evalCheck(allOpsRule, 2, [r1, rOk]).violated, "rising allows equal/higher value");

  // range (1-line proof, b === null!)
  const rgBad = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { hp: 150 });
  const rgOk = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { hp: 80 });
  const pRange = await R.buildProof({ rulePath: ["hub", "test", "rule"], ruleBody: allOpsRule, ruleHash: rHash, check: 3, lines: [rgBad], word: wPure });
  const vRange = await R.verifyProof(pRange);
  ok(vRange.ok && vRange.b === null && vRange.lines.length === 1, "range produces valid 1-line proof with b===null");
  ok(!R.evalCheck(allOpsRule, 3, [rgOk]).violated, "range passes value within [min,max]");

  // oneof (1-line proof)
  const ooBad = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { role: "wizard" });
  const ooOk = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { role: "medic" });
  ok(R.evalCheck(allOpsRule, 4, [ooBad]).violated && !R.evalCheck(allOpsRule, 4, [ooOk]).violated, "oneof checks literal list");

  // step with timeField + perMs (NTP backward clock step must NOT fade honest key; real teleport still caught)
  const st1 = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { x: 0, y: 0, t: 1000 });
  const stOk = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { x: 8, y: 6, t: 1100 }); // dist=10 <= 5 + 0.1*100 = 15
  const stBad = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { x: 30, y: 0, t: 1100 }); // dist=30 > 15
  const stBack = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { x: 0, y: 0, t: 999 }); // NTP -1ms step, no movement
  const stBackJump = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { x: 30, y: 0, t: 999 }); // dt<0 + teleport
  ok(!R.evalCheck(allOpsRule, 5, [st1, stOk]).violated, "step(perMs) allows honest movement");
  ok(R.evalCheck(allOpsRule, 5, [st1, stBad]).violated, "step(perMs) catches teleport");
  ok(!R.evalCheck(allOpsRule, 5, [st1, stBack]).violated, "step(perMs) does not fade honest key on NTP backward clock step");
  ok(R.evalCheck(allOpsRule, 5, [st1, stBackJump]).violated, "step(perMs) still catches teleport when clock moved backwards");

  // step without perMs scales honestly with seq gap
  const lv1 = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { level: 1 });
  const lv3Ok = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 3, { level: 3 }); // gap 2, delta 2 <= 1*2
  const lv2Bad = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { level: 4 }); // gap 1, delta 3 > 1*1
  ok(!R.evalCheck(allOpsRule, 7, [lv1, lv3Ok]).violated, "step(seq) allows skipped intermediate lines");
  ok(R.evalCheck(allOpsRule, 7, [lv1, lv2Bad]).violated, "step(seq) catches oversized jump");

  // near with `when` guard
  const nrOk = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { kind: "spawn", spawnId: "a", x: 6, y: 8 }); // d^2=100 <= 100
  const nrBad = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { kind: "spawn", spawnId: "a", x: 11, y: 0 }); // d^2=121 > 100
  const nrUnknown = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { kind: "spawn", spawnId: "secret", x: 0, y: 0 });
  const nrWalk = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 2, { kind: "move", spawnId: "a", x: 500, y: 500 });
  ok(!R.evalCheck(allOpsRule, 6, [nrOk]).violated, "near allows spawn within maxDist");
  ok(R.evalCheck(allOpsRule, 6, [nrBad]).violated, "near catches spawn outside maxDist");
  ok(R.evalCheck(allOpsRule, 6, [nrUnknown]).violated, "near catches unlisted point id");
  ok(!R.evalCheck(allOpsRule, 6, [nrWalk]).violated, "near with when:kind=spawn ignores move lines");

  // Word requirement: proof without valid word MUST fail; word signed AFTER timestamped line MUST fail!
  const noWordProof = await R.buildProof({ rulePath: ["hub", "test", "rule"], ruleBody: allOpsRule, ruleHash: rHash, check: 3, lines: [rgBad], word: null });
  ok(!(await R.verifyProof(noWordProof)).ok, "proof without signed word is refused");
  const pastLine = await rawLine(kPure.id, "app/test/s1", "aaaaaaaa1111", 1, { hp: 200, ts: wPure.ts - 3600_000 });
  const lateWordProof = await R.buildProof({ rulePath: ["hub", "test", "rule"], ruleBody: allOpsRule, ruleHash: rHash, check: 3, lines: [pastLine], word: wPure });
  ok(!(await R.verifyProof(lateWordProof)).ok, "proof fails when word was signed after the line's signed timestamp");

  // Shipped built-in rule seeded on tree & versionable via pkg.versions
  const shipVer = await kPure.call("pkg.versions", { path: R.SHIPPED_PATH });
  ok(shipVer && shipVer.versions.length === 1 && shipVer.versions[0].builtin === LT.BOOT_ABI,
    "shipped bond rule seeded at /hub/sys/rules/bond as ABI builtin");

  // ---- 2. HistoryMap-like game rule end-to-end (word + entry + pledge + adoption) ----------
  const host = await bootNode("hm-host");
  const player = await bootNode("hm-player");
  const bystander = await bootNode("hm-bystander");

  // Before signing shipped word: view works, opening/sending/entry blocked
  ok((await host.call("bond.view")).word.signed === false, "view() reports word.signed=false initially");
  ok(!(await host.call("bond.quote", { to: player.id.pubHex, amt: MICRO })).ok, "quote blocked before signing shipped word");
  ok(!(await host.call("bond.entry", { from: player.id.pubHex })).ok, "entry blocked before host signs shipped word");

  // Sign shipped word on all three nodes (verify OS confirmation text is neutral/factual & shows hash)
  let wordPrompts = [];
  host._bondConfirmWord = async (info) => { wordPrompts.push(info.prompt); return true; };
  const wHost = await host.call("bond.word", { sign: true });
  await player.call("bond.word", { sign: true });
  await bystander.call("bond.word", { sign: true });
  ok(wHost.ok && wHost.signed && wordPrompts.length === 1 && wordPrompts[0].includes(wHost.hash) && wordPrompts[0].includes(R.WORD_TEXT),
    "bond.word({sign:true}) shows rule hash and exact factual statement in OS confirmation");
  ok((await host.call("bond.view")).word.signed === true, "view() reports word.signed=true after signing");

  // Open & grow bonds: host—player (n=42) and bystander—player (n=42)
  await host.call("people.set", [player.id.traceid, player.id.pubHex, ["friend"]]);
  await player.call("people.set", [host.id.traceid, host.id.pubHex, ["friend"]]);
  await bystander.call("people.set", [player.id.traceid, player.id.pubHex, ["friend"]]);
  await player.call("people.set", [bystander.id.traceid, bystander.id.pubHex, ["friend"]]);
  const hpLk = link(host, player);
  const bpLk = link(bystander, player);
  for (let d = 1; d <= 42; d++) {
    await until(async () => {
      const vh = (await host.call("bond.view")).bonds.find((x) => x.pub === player.id.pubHex);
      const vb = (await bystander.call("bond.view")).bonds.find((x) => x.pub === player.id.pubHex);
      return vh && vb && vh.n >= d && vb.n >= d;
    }, 3000);
    if (d < 42) { clockOffsetMs += 86_400_000; hpLk.wake(); bpLk.wake(); }
  }
  await sleep(100);

  // Publish HistoryMap session rule JSON onto the tree
  const HM_PATH = ["hub", "poc", "historymap", "rule"];
  const HM_RULE = {
    v: 1,
    name: "HistoryMap Session",
    realm: "app/hub/poc/historymap/session/*",
    checks: [
      { op: "once", name: "split" },
      { op: "fixed", field: "spawnId", name: "changed spawn" },
      { op: "near", idField: "spawnId", fields: ["x", "y"], points: { harbour: [100, 200], gate: [500, 50] }, maxDist: 10, when: { field: "kind", eq: "spawn" }, name: "bad spawn" },
      { op: "step", fields: ["x", "y"], max: 5, perMs: 0.1, timeField: "t", name: "teleport" },
    ],
  };
  await host.db.writeJSON(HM_PATH, HM_RULE, { kind: "rule", name: HM_RULE.name });
  await player.db.writeJSON(HM_PATH, HM_RULE, { kind: "rule", name: HM_RULE.name });
  const hmHash = await R.ruleHash(HM_RULE);

  // Host adopts HistoryMap rule; bystander does NOT adopt it!
  await host.call("bond.word", { rule: { path: HM_PATH, hash: hmHash }, adopt: true });

  // Player pays entry fee + pledge BEFORE signing HistoryMap word -> bond.entry({rules:[hmHash]}) MUST refuse!
  const pl = await player.call("bond.pledge", { to: host.id.pubHex, amt: 5 * MICRO, ttl: 60000, fee: 1 * MICRO });
  ok(pl.ok && pl.id && pl.feeId, "player paid entry fee and locked pledge");
  await until(async () => (await host.call("bond.entry", { from: player.id.pubHex, id: pl.feeId, pledge: pl.id })).ok, 2000);
  const entBeforeWord = await host.call("bond.entry", { from: player.id.pubHex, id: pl.feeId, pledge: pl.id, rules: [hmHash] });
  ok(!entBeforeWord.ok && entBeforeWord.missingRules && entBeforeWord.missingRules.includes(hmHash),
    "bond.entry refuses player who has not signed the game rule word");

  // Player signs HistoryMap word -> synced to Host via EUS Live/Port under `bond` tag!
  const wPlayerHm = await player.call("bond.word", { rule: { path: HM_PATH, hash: hmHash }, sign: true });
  ok(wPlayerHm.ok && wPlayerHm.hash === hmHash, "player signed HistoryMap rule word");
  // Let Host receive player's word via real Port meeting (or Live)
  await host.port._runVisit({ pub: player.id.pubHex, sid: "p" }, null, 0);
  await until(async () => (await host.call("bond.entry", { from: player.id.pubHex, id: pl.feeId, pledge: pl.id, rules: [hmHash] })).ok, 3000);
  const entAfterWord = await host.call("bond.entry", { from: player.id.pubHex, id: pl.feeId, pledge: pl.id, rules: [hmHash] });
  ok(entAfterWord.ok && entAfterWord.words[hmHash].ok && entAfterWord.fee.state === "done" && entAfterWord.pledge.state === "active",
    "bond.entry succeeds once player signed the game rule word + fee + pledge");

  // Player signs honest spawn + honest walk + then teleports in session 42!
  const hmApp = { path: ["hub", "poc", "historymap"], key: "hub/poc/historymap", name: "HistoryMap" };
  const origCh = LT.ui.choice;
  LT.ui.choice = async () => "allow";
  const tBase = simNow();
  const lSpawn = await LT.Gate.exec(player, hmApp, "call", ["bond.sign", { realm: "session/42", body: { kind: "spawn", spawnId: "harbour", x: 103, y: 196, t: tBase } }]);
  const lWalk = await LT.Gate.exec(player, hmApp, "call", ["bond.sign", { realm: "session/42", body: { kind: "move", spawnId: "harbour", x: 150, y: 200, t: tBase + 1000 } }]);
  // Honest kernel refuses to sign a line that breaks our own signed HistoryMap rule!
  const refusedTp = await LT.Gate.exec(player, hmApp, "call", ["bond.sign", { realm: "session/42", body: { kind: "move", spawnId: "harbour", x: 900, y: 200, t: tBase + 1100 } }]);
  ok(refusedTp && refusedTp.ok === false && !refusedTp.sig, `bond.sign refuses to sign app line that breaks own signed rule (${refusedTp && refusedTp.why})`);
  // Simulate modified cheating client bypassing bond.sign to produce a real teleport proof:
  const lTeleport = await rawLine(player.id, lWalk.realm, lWalk.lane, lWalk.seq + 1, { kind: "move", spawnId: "harbour", x: 900, y: 200, t: tBase + 1100 });
  LT.ui.choice = origCh;

  ok(!R.evalCheck(HM_RULE, 2, [lSpawn]).violated, "honest harbour spawn passes near check");
  ok(!R.evalCheck(HM_RULE, 3, [lSpawn, lWalk]).violated, "honest walk passes step check");
  ok(R.evalCheck(HM_RULE, 3, [lWalk, lTeleport]).violated, "teleport breaks HistoryMap step check");

  // Host builds proof & claims player's pledge using the universal rule proof!
  const tpClaim = await host.call("bond.claimPledge", {
    id: pl.id,
    rule: { path: HM_PATH, hash: hmHash, body: HM_RULE },
    check: 3,
    lines: [lWalk, lTeleport],
  });
  ok(tpClaim.ok && tpClaim.echo && tpClaim.amt === 5 * MICRO, `host claimed pledge with HistoryMap teleport proof (${JSON.stringify(tpClaim)})`);
  const hostEdgePlayer = (await host.call("bond.view")).bonds.find((x) => x.pub === player.id.pubHex);
  ok(hostEdgePlayer && hostEdgePlayer.state === "faded" && hostEdgePlayer.echo === tpClaim.echo, "player faded on host after HistoryMap proof");
  const inspectTp = await host.call("bond.echo", { id: tpClaim.echo });
  ok(inspectTp && inspectTp.ok && inspectTp.rule.hash === hmHash && inspectTp.rule.check === 3 && inspectTp.marks.length >= 1,
    "bond.echo returns rule metadata and marks list");

  // Bystander has NOT adopted HM_RULE -> reporting the valid proof to bystander must NOT fade bystander's bond!
  const byRep = await bystander.call("bond.report", {
    rule: { path: HM_PATH, hash: hmHash, body: HM_RULE },
    check: 3,
    lines: [lWalk, lTeleport],
    word: (await player.call("bond.word", {})).rules.find((x) => x.hash === hmHash) ? undefined : undefined,
  });
  // Sync player's HM word to bystander first so bystander can verify the word too
  await bystander.port._runVisit({ pub: player.id.pubHex, sid: "p2" }, null, 0);
  let byRep2;
  for (let i = 0; i < 40; i++) {
    byRep2 = await bystander.call("bond.report", { rule: { path: HM_PATH, hash: hmHash, body: HM_RULE }, check: 3, lines: [lWalk, lTeleport] });
    if (byRep2.ok || !/invalid proof/i.test(byRep2.why || "")) break; // the word may still be on its way
    await new Promise((r) => setTimeout(r, 50));
  }
  ok(!byRep2.ok && /not adopted/i.test(byRep2.why || ""), `unadopted rule does not fade bystander (${byRep2.why})`);
  ok((await bystander.call("bond.view")).bonds.find((x) => x.pub === player.id.pubHex).state !== "faded",
    "bystander who did not adopt game rule keeps bond unfaded");

  hpLk.drop(); bpLk.drop();
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
