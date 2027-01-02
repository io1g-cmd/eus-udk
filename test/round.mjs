// node test/round.mjs — round tables built on core/pact.js:
// 1) All 3 security holes closed: (a) stranger round rewrite, (b) unfixed contact-list drift, (c) post-close backdated ts
// 2) Lifecycle (open, add, say, live, weighted voting, signed summary minutes deciding nothing, legacy v1 read-only)
// 3) Nested 3-level tables of tables (LT.Pact.decide recursion, unseated child ignored, equivocation -> rule.js once proof, swapped roll)
// 4) 2 & 3 kernels parting, acting & meeting in random order with loss/duplicates; own two devices; restart (new lane)
// 5) 100,000-key Merkle roster; device that never saw the opening
// 6) Recognition via relation tags + defaults + once-per-device carry-out of `does` with basis & LT.Pact.merge
// 7) Speed of round.list with 2,000 rounds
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String((e && e.message) || e); } };

async function bootNode(name, fixedId) {
  const id = fixedId || await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

async function carryJson(from, to, prefix, opts = {}) {
  const wire = [];
  await from.ledger.each(prefix, async (c) => {
    if (opts.filter && !opts.filter(c)) return;
    const blobs = {};
    for (const h of [c.hash, c.meta]) {
      if (!h) continue;
      const b = await from.blobs.get(h);
      if (b) blobs[h] = Buffer.from(b).toString("base64");
    }
    wire.push({ c, blobs });
  });
  let payload = JSON.parse(JSON.stringify(wire));
  if (opts.shuffle) {
    let seed = opts.seed || 17;
    const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
    for (let i = payload.length - 1; i > 0; i--) { const j = rnd(i + 1); [payload[i], payload[j]] = [payload[j], payload[i]]; }
  }
  if (opts.dropEvery) payload = payload.filter((_, i) => i % opts.dropEvery !== 0);
  if (opts.dup) payload = payload.concat(payload.slice(0, Math.ceil(payload.length / 2)));
  for (const item of payload) {
    for (const [, b64] of Object.entries(item.blobs)) {
      await to.blobs.put(Uint8Array.from(Buffer.from(b64, "base64")));
    }
    await to.ledger.merge(item.c);
  }
}

async function main() {
  // ---- 1. THE THREE HOLES (all must be closed at the root!) --------------------------------
  // Hole (a): stranger writes his own claim at somebody else's round path with who=[stranger]
  {
    const alice = await bootNode("ha-a"), bob = await bootNode("ha-b"), carol = await bootNode("ha-c"), stranger = await bootNode("ha-s");
    const mA = await alice.call("matter.raise", [{ kind: "home.door", text: "Unlock?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["home"] }]);
    const rA = await alice.call("round.open", { at: ["home"], title: "Home door", agenda: [mA.path], who: { pubs: [alice.id.pubHex, bob.id.pubHex, carol.id.pubHex] }, rule: { pass: "half" } });
    await carryJson(alice, stranger, ["home"]);
    // Stranger overwrites rA.path with a fake pact containing only himself!
    const fakePact = await LT.Pact.make({ about: ["home"], who: [stranger.id.pubHex], n: 1 });
    await stranger.db.writeJSON(rA.path, { v: "eus.round/2", pactId: fakePact.id, pact: fakePact.pact, title: "Hijacked", agenda: [mA.path], rule: { pass: "half", by: "person" }, seats: [], opens: Date.now(), closes: 0, chair: stranger.id.pubHex, salt: "fake", ts: Date.now() + 100 });
    await stranger.call("matter.answer", { paths: [mA.path], act: "yes" });
    await carryJson(stranger, alice, ["home"]);
    await carryJson(stranger, bob, ["home"]);
    await carryJson(alice, bob, ["home"]);
    const gA = await alice.call("round.get", { path: rA.path });
    const gB = await bob.call("round.get", { path: rA.path });
    ok(gA.of === 3 && gB.of === 3 && gA.agenda[0].tally.passed === null && gB.agenda[0].tally.passed === null,
      "Hole (a): stranger claim at another's round path rejected by hash-bound id on every device");
  }

  // Hole (b): round without explicit list fixes list at opening; 3 devices with different contacts agree!
  {
    const b1 = await bootNode("hb-1"), b2 = await bootNode("hb-2"), b3 = await bootNode("hb-3");
    await b2.call("people.link", [b1.id.traceid, b1.id.pubHex, "friend"]);
    await b3.call("people.link", [b1.id.traceid, b1.id.pubHex, "friend"]);
    await b3.call("people.link", [b2.id.traceid, b2.id.pubHex, "friend"]);
    const mB = await b1.call("matter.raise", [{ kind: "park.gate", text: "Open gate?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["park"] }]);
    const rB = await b1.call("round.open", { at: ["park"], title: "Park", agenda: [mB.path], rule: { pass: "half" } });
    await b1.call("matter.answer", { paths: [mB.path], act: "yes" });
    for (const x of [b2, b3]) await carryJson(b1, x, ["park"]);
    const [gb1, gb2, gb3] = await Promise.all([b1, b2, b3].map((x) => x.call("round.get", { path: rB.path })));
    ok(gb1.of === gb2.of && gb2.of === gb3.of && gb1.agenda[0].tally.passed === gb2.agenda[0].tally.passed && gb2.agenda[0].tally.passed === gb3.agenda[0].tally.passed,
      `Hole (b): round without explicit list fixed at opening -> 3 devices agree (of=${gb1.of}, out=${gb1.agenda[0].tally.passed})`);
  }

  // Hole (c): answer signed after closing with backdated earlier ts cannot flip a closed result!
  {
    const c1 = await bootNode("hc-1"), c2 = await bootNode("hc-2"), c3 = await bootNode("hc-3");
    const mC = await c1.call("matter.raise", [{ kind: "dock.fee", text: "Keep fee?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["dock"] }]);
    const mOther = await c1.call("matter.raise", [{ kind: "dock.other", text: "Other?", acts: [{ id: "ok", label: "Ok" }] }, { at: ["dock"] }]);
    const closes = Date.now() + 200;
    const rC = await c1.call("round.open", { at: ["dock"], title: "Dock", agenda: [mC.path, mOther.path], who: { pubs: [c1.id.pubHex, c2.id.pubHex, c3.id.pubHex] }, rule: { pass: "half" }, closes });
    for (const x of [c2, c3]) await carryJson(c1, x, ["dock"]);
    await c1.call("round.answer", { path: rC.path, matter: mC.path, act: "yes", ts: closes - 100 });
    await c2.call("round.answer", { path: rC.path, matter: mC.path, act: "yes", ts: closes - 90 });
    await carryJson(c2, c1, ["dock"]);
    const sumBefore = await c1.call("round.close", { path: rC.path });
    // After closing, c2 signs ANY line after closes (here on mOther at closes + 5000), then tries to backdate "no" on mC with ts = closes - 10!
    await c2.call("round.answer", { path: rC.path, matter: mOther.path, act: "ok", ts: closes + 5000 });
    await c2.call("round.answer", { path: rC.path, matter: mC.path, act: "no", ts: closes - 10 });
    // Also inject a raw legacy .r/<pub> claim with backdated claimTs!
    await c2.db.writeJSON([...mC.path, ".r", c2.id.pubHex], { act: "no", args: {}, ts: closes - 10 }, null, { claimTs: closes - 10 });
    await carryJson(c2, c1, ["dock"]);
    const gAfter = await c1.call("round.get", { path: rC.path });
    ok(sumBefore.items[0].outcome === "yes" && gAfter.agenda[0].tally.passed === "yes" && gAfter.agenda[0].tally.for.yes === 2 && !gAfter.agenda[0].tally.for.no,
      "Hole (c): post-close backdated answer cannot flip a closed result (monotonic lane time + pact lines)");
  }

  // ---- 2. Lifecycle: add, say, live, weighted voting, closing decides nothing, legacy v1 read-only ----
  {
    const chair = await bootNode("r-chair"), p1 = await bootNode("r-p1"), p2 = await bootNode("r-p2"), stranger = await bootNode("r-stranger");
    const eligPubs = [chair.id.pubHex, p1.id.pubHex, p2.id.pubHex];
    const m1 = await chair.call("matter.raise", [{ kind: "harbour.gate", text: "Keep harbour gate lit?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["hub", "world", "harbour"] }]);
    const closesAt = Date.now() + 5000;
    const rnd = await chair.call("round.open", {
      at: ["hub", "world", "harbour"], title: "Harbour evening lighting", agenda: [m1.path],
      who: { pubs: eligPubs }, rule: { pass: "half", by: "person" }, closes: closesAt,
    });
    ok(rnd && rnd.path.includes(".round") && /^[0-9a-f]{64}$/.test(rnd.id) && /^[0-9a-f]{64}$/.test(rnd.pactId),
      "round.open creates hash-bound pact round");

    const m2 = await chair.call("matter.raise", [{ kind: "harbour.bench", text: "Add benches?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["hub", "world", "harbour"] }]);
    await chair.call("round.add", { path: rnd.path, matter: m2.path });
    await chair.call("round.say", { path: rnd.path, text: "Solar lamps cut wiring cost." });
    const lv = await chair.call("round.live", { path: rnd.path, dry: true });
    ok(lv && lv.room === "round-" + rnd.id, "round.live attaches media room");

    for (const n of [p1, p2, stranger]) await carryJson(chair, n, ["hub", "world", "harbour"]);
    // p1 changes vote ("no" -> "yes"); chair votes "yes"; p2 votes on m2 timely first, then votes late on m1; stranger votes "no"
    await p1.call("matter.answer", { paths: [m1.path], act: "no", note: "first thought" });
    await p1.call("matter.answer", { paths: [m1.path], act: "yes", note: "changed mind" });
    await chair.call("matter.answer", { paths: [m1.path], act: "yes", note: "safe walk" });
    await p2.call("matter.answer", { paths: [m2.path], act: "no", note: "too narrow" });
    await p2.call("round.answer", { path: rnd.path, matter: m1.path, act: "no", ts: closesAt + 5000 });
    await stranger.call("matter.answer", { paths: [m1.path], act: "no" });
    for (const n of [p1, p2, stranger]) await carryJson(n, chair, ["hub", "world", "harbour"]);

    const rLive = await chair.call("round.get", { path: rnd.path });
    const t1 = rLive.agenda[0].tally;
    ok(rLive.state === "live" && rLive.said.length === 1 && t1.for.yes === 2 && !t1.for.no && t1.got === 2 && t1.of === 3 && t1.passed === "yes",
      "changed vote counts once, late answer ignored, stranger ignored");

    // Closing is a readable summary only: any participant can publish it, and a late-arriving timely vote still counts via LT.Pact.decide!
    await chair.call("matter.answer", { paths: [m2.path], act: "yes" });
    await carryJson(chair, p1, ["hub", "world", "harbour"]);
    await carryJson(p2, p1, ["hub", "world", "harbour"]);
    const summaryBeforeP1 = await p1.call("round.close", { path: rnd.path, next: "Install lamps" });
    ok(summaryBeforeP1.v === "eus.round.result/1" && summaryBeforeP1.items[1].outcome === null,
      "non-chair can publish readable summary; m2 not yet decided (1 yes, 1 no)");
    // p1 signs a timely vote for m2 AFTER summary was published: closing decides NOTHING, LT.Pact.decide decides!
    await p1.call("round.answer", { path: rnd.path, matter: m2.path, act: "yes", ts: closesAt - 100 });
    await carryJson(p1, chair, ["hub", "world", "harbour"]);
    const afterClose = await chair.call("round.get", { path: rnd.path });
    ok(afterClose.agenda[1].tally.passed === "yes" && afterClose.agenda[1].dissent.length === 1 && afterClose.agenda[1].dissent[0].note === "too narrow",
      "closing decides nothing: timely pact line arriving after summary still settles via LT.Pact.decide + dissent preserved");

    // Weighted voting (`by: "weight:shares"`)
    const mW = await chair.call("matter.raise", [{ kind: "coop.split", text: "Split?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["hub", "coop"] }]);
    const rW = await chair.call("round.open", {
      at: ["hub", "coop"], title: "Coop shares", agenda: [mW.path],
      who: { pubs: eligPubs, weights: { [chair.id.pubHex]: 4, [p1.id.pubHex]: 1, [p2.id.pubHex]: 1 } },
      rule: { pass: "half", by: "weight:shares" },
    });
    for (const n of [p1, p2]) await carryJson(chair, n, ["hub", "coop"]);
    await chair.call("matter.answer", { paths: [mW.path], act: "yes" });
    await p1.call("matter.answer", { paths: [mW.path], act: "no" });
    await p2.call("matter.answer", { paths: [mW.path], act: "no" });
    for (const n of [p1, p2]) await carryJson(n, chair, ["hub", "coop"]);
    const wTally = (await chair.call("round.get", { path: rW.path })).agenda[0].tally;
    ok(wTally.for.yes === 4 && wTally.for.no === 2 && wTally.of === 6 && wTally.passed === "yes",
      "weighted voting runs through pact weights (4 vs 2 of 6)");

    // Legacy v1 round already stored opens read-only
    const legPath = ["legacy", ".round", "old-r1"];
    await chair.db.writeJSON(legPath, { v: "eus.round/1", title: "Old V1", agenda: [], who: { pubs: [chair.id.pubHex] }, rule: { pass: "half" }, opens: Date.now(), closes: 0, chair: chair.id.pubHex });
    const legView = await chair.call("round.get", { path: legPath });
    const legMutErr = await throws(() => chair.call("round.close", { path: legPath }));
    ok(legView && legView.readOnly === true && legView.mayClose === false && legMutErr.includes("read-only"),
      "legacy eus.round/1 round opens read-only and refuses mutation");
  }

  // ---- 3. Nested 3-level tables of tables via LT.Pact.decide + equivocation proof + swapped roll ----
  {
    const wChair = await bootNode("w3-chair"), cAChair = await bootNode("cA-chair"), cBChair = await bootNode("cB-chair"), fakeChair = await bootNode("fake-chair");
    const citizens = [];
    for (let i = 0; i < 12; i++) citizens.push(await bootNode("c3-" + i));
    const obs = await bootNode("obs-3lvl");
    const globalMatter = await wChair.call("matter.raise", [{ kind: "earth.charter", text: "Adopt charter?", acts: [{ id: "yes", label: "Adopt" }, { id: "no", label: "Hold" }] }, { at: ["hub", "earth"] }]);

    const wardSpecs = [
      { id: "w1", city: "cityA", at: ["hub", "earth", "cityA", "w1"], group: citizens.slice(0, 3), votes: ["yes", "yes", "no"] },
      { id: "w2", city: "cityA", at: ["hub", "earth", "cityA", "w2"], group: citizens.slice(3, 6), votes: ["yes", "yes", "yes"] },
      { id: "w1", city: "cityB", at: ["hub", "earth", "cityB", "w1"], group: citizens.slice(6, 9), votes: ["yes", "yes", "no"] },
      { id: "w2", city: "cityB", at: ["hub", "earth", "cityB", "w2"], group: citizens.slice(9, 12), votes: ["yes", "no", "yes"] },
    ];
    const rCityA = await cAChair.call("round.open", {
      at: ["hub", "earth", "cityA"], title: "City A", agenda: [globalMatter.path], rule: { pass: "half", by: "realm" },
      seats: wardSpecs.filter((w) => w.city === "cityA").map((w) => ({ id: w.id, at: w.at, roll: w.group.map((c) => c.id.pubHex) })),
    });
    const rCityB = await cBChair.call("round.open", {
      at: ["hub", "earth", "cityB"], title: "City B", agenda: [globalMatter.path], rule: { pass: "half", by: "realm" },
      seats: wardSpecs.filter((w) => w.city === "cityB").map((w) => ({ id: w.id, at: w.at, roll: w.group.map((c) => c.id.pubHex) })),
    });
    await carryJson(cAChair, wChair, ["hub", "earth", "cityA"]);
    await carryJson(cBChair, wChair, ["hub", "earth", "cityB"]);
    const rWorld = await wChair.call("round.open", {
      at: ["hub", "earth"], title: "World Charter", agenda: [globalMatter.path], rule: { pass: "half", by: "realm" },
      seats: [
        { id: "cityA", at: ["hub", "earth", "cityA"], round: rCityA.path },
        { id: "cityB", at: ["hub", "earth", "cityB"], round: rCityB.path },
      ],
    });
    ok(rWorld.pact.who.includes(rCityA.pactId) && rWorld.pact.who.includes(rCityB.pactId),
      "parent nested table fixes child pact ids directly in pact.who");

    for (const w of wardSpecs) {
      const lead = w.group[0];
      await carryJson(wChair, lead, ["hub", "earth"]);
      const wr = await lead.call("round.open", {
        at: w.at, title: "Ward " + w.city + "/" + w.id, agenda: [globalMatter.path],
        who: { pubs: w.group.map((c) => c.id.pubHex) }, rule: { pass: "half", by: "person" },
        up: w.city === "cityA" ? rCityA.path : rCityB.path,
      });
      for (let i = 0; i < w.group.length; i++) {
        await carryJson(wChair, w.group[i], ["hub", "earth"]);
        await carryJson(lead, w.group[i], w.at);
        await w.group[i].call("matter.answer", { paths: [globalMatter.path], act: w.votes[i] });
        await carryJson(w.group[i], obs, ["hub", "earth"]);
      }
      await carryJson(lead, obs, w.at);
    }
    await carryJson(wChair, obs, ["hub", "earth"]);
    await carryJson(cAChair, obs, ["hub", "earth", "cityA"]);
    await carryJson(cBChair, obs, ["hub", "earth", "cityB"]);
    // Unseated fake city is ignored by pact.who
    await carryJson(wChair, fakeChair, ["hub", "earth"]);
    const rFake = await fakeChair.call("round.open", {
      at: ["hub", "earth", "fakeCity"], title: "Fake", agenda: [globalMatter.path],
      who: { pubs: [fakeChair.id.pubHex] }, rule: { pass: "half" }, up: rWorld.path,
    });
    await fakeChair.call("matter.answer", { paths: [globalMatter.path], act: "no" });
    await carryJson(fakeChair, obs, ["hub", "earth", "fakeCity"]);

    const obsView = await obs.call("round.get", { path: rWorld.path });
    ok(obsView.kids.length === 2 && obsView.kids.every((k) => k.status === "counted") && obsView.agenda[0].tally.passed === "yes" && obsView.agenda[0].tally.got === 2,
      "3-level nested table decided purely by LT.Pact.decide from leaf pact lines; unseated city ignored");
    ok((await obs.call("round.list", { at: ["hub", "earth"] })).length === 8, "round.list sees all nested rounds");

    // Equivocation (two different bodies for same lane+seq) -> contradicting + rule.js `once` proof!
    const liar = await bootNode("liar-1"), honest = await bootNode("honest-1"), par = await bootNode("par-eq");
    const mEq = await par.call("matter.raise", [{ kind: "eq.q", text: "Q?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["eq"] }]);
    const rPar = await par.call("round.open", {
      at: ["eq"], title: "Parent Eq", agenda: [mEq.path], rule: { pass: "half", by: "realm" },
      seats: [{ id: "s1", at: ["eq", "s1"], roll: [liar.id.pubHex, honest.id.pubHex] }],
    });
    await carryJson(par, liar, ["eq"]);
    const rSeat = await liar.call("round.open", {
      at: ["eq", "s1"], title: "Seat 1", agenda: [mEq.path], who: { pubs: [liar.id.pubHex, honest.id.pubHex] }, rule: { pass: "half" }, up: rPar.path,
    });
    const cEq = await LT.Pact.open(rSeat.pactId, mEq.path);
    const l1 = { v: 1, by: liar.id.pubHex, realm: "pact", lane: "deadbeef1234", seq: 1, body: { pact: rSeat.pactId, of: cEq.id, out: "yes", was: [], ts: Date.now() } };
    l1.sig = LT.U.hex(await liar.id.sign(LT.Rule.linePayload(l1)));
    const l2 = { v: 1, by: liar.id.pubHex, realm: "pact", lane: "deadbeef1234", seq: 1, body: { pact: rSeat.pactId, of: cEq.id, out: "no", was: [], ts: Date.now() } };
    l2.sig = LT.U.hex(await liar.id.sign(LT.Rule.linePayload(l2)));
    await liar.db.writeJSON([...rSeat.path, ".l", cEq.id, await LT.Pact.nameOf(l1)], l1);
    await liar.db.writeJSON([...rSeat.path, ".l", cEq.id, await LT.Pact.nameOf(l2)], l2);
    await carryJson(liar, par, ["eq", "s1"]);
    const eqView = await par.call("round.get", { path: rPar.path });
    const proofChk = eqView.kids[0].proof ? LT.Rule.evalCheck(LT.Rule.SHIPPED_RULE, 0, eqView.kids[0].proof.lines) : null;
    ok(eqView.kids[0].status === "contradicting" && eqView.agenda[0].tally.got === 0 && proofChk && proofChk.violated === true,
      "equivocation (same lane+seq, two bodies) -> contradicting seat, 0 votes, core/rule.js once proof");

    // Swapped voter roll produces a DIFFERENT pactId -> contributes 0 voices automatically!
    const swPar = await bootNode("sw-par"), swChair = await bootNode("sw-ch"), swImp = await bootNode("sw-imp");
    const mSw = await swPar.call("matter.raise", [{ kind: "sw.q", text: "Sw?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["sw"] }]);
    const rSwPar = await swPar.call("round.open", {
      at: ["sw"], title: "Sw Parent", agenda: [mSw.path], rule: { pass: "half", by: "realm" },
      seats: [{ id: "s1", at: ["sw", "s1"], roll: [swChair.id.pubHex, honest.id.pubHex] }],
    });
    await carryJson(swPar, swChair, ["sw"]); await carryJson(swPar, swImp, ["sw"]);
    const rSw = await swChair.call("round.open", {
      at: ["sw", "s1"], title: "Swapped", agenda: [mSw.path], who: { pubs: [swChair.id.pubHex, swImp.id.pubHex] }, rule: { pass: "half" }, up: rSwPar.path,
    });
    await carryJson(swChair, swImp, ["sw"]);
    await swChair.call("matter.answer", { paths: [mSw.path], act: "yes" });
    await swImp.call("matter.answer", { paths: [mSw.path], act: "yes" });
    await carryJson(swChair, swPar, ["sw"]); await carryJson(swImp, swPar, ["sw"]);
    const swView = await swPar.call("round.get", { path: rSwPar.path });
    ok(rSw.pactId !== rSwPar.seats[0].pactId && swView.agenda[0].tally.got === 0 && swView.kids[0].status === "missing",
      "swapped voter roll yields different pactId and contributes 0 voices");
  }

  // ---- 4. 2 & 3 kernels parting, acting & meeting in random order with loss/dups + own 2 devices + restart ----
  {
    const k1 = await bootNode("part-1"), k2 = await bootNode("part-2"), k3 = await bootNode("part-3");
    const mP = await k1.call("matter.raise", [{ kind: "part.q", text: "Go north?", acts: [{ id: "north", label: "N" }, { id: "south", label: "S" }] }, { at: ["part"] }]);
    const rP = await k1.call("round.open", {
      at: ["part"], title: "Route", agenda: [mP.path], who: { pubs: [k1.id.pubHex, k2.id.pubHex, k3.id.pubHex] }, rule: { pass: "half" },
    });
    await carryJson(k1, k2, ["part"]); await carryJson(k1, k3, ["part"]);
    // Part: k1 & k2 vote apart, k3 votes south then changes mind to north
    await k1.call("round.answer", { path: rP.path, matter: mP.path, act: "north" });
    await k2.call("round.answer", { path: rP.path, matter: mP.path, act: "south" });
    await k3.call("round.answer", { path: rP.path, matter: mP.path, act: "south" });
    await k3.call("round.answer", { path: rP.path, matter: mP.path, act: "north" });
    // Meet with packet loss first, then full refill in shuffled order with duplicates!
    await carryJson(k3, k1, ["part"], { dropEvery: 2, shuffle: true, seed: 11 });
    await carryJson(k1, k2, ["part"], { shuffle: true, dup: true, seed: 23 });
    await carryJson(k2, k3, ["part"], { shuffle: true, dup: true, seed: 37 });
    for (const [a, b, sd] of [[k1, k2, 41], [k2, k3, 43], [k3, k1, 47], [k1, k3, 53], [k3, k2, 59]]) {
      await carryJson(a, b, ["part"], { shuffle: true, dup: true, seed: sd });
    }
    const [g1, g2, g3] = await Promise.all([k1, k2, k3].map((x) => x.call("round.get", { path: rP.path })));
    const h1 = g1.agenda[0].tally.answersHash, h2 = g2.agenda[0].tally.answersHash, h3 = g3.agenda[0].tally.answersHash;
    ok(h1 === h2 && h2 === h3 && g1.agenda[0].tally.passed === "north" && g1.agenda[0].tally.splits.length === 0,
      "3 kernels parting, losing messages, refilling in random order with duplicates -> identical hash & outcome");

    // Own two devices answering differently while apart -> open (nobody blamed), saying once more settles!
    const myId = await LT.deriveIdentity(["own-dev", "own-dev", "own-dev"], "own@x");
    const phone = await bootNode("phone", myId), laptop = await bootNode("laptop", myId), peer = await bootNode("own-peer");
    const mO = await phone.call("matter.raise", [{ kind: "own.c", text: "Colour?", acts: [{ id: "red", label: "R" }, { id: "blue", label: "B" }] }, { at: ["own"] }]);
    const rO = await phone.call("round.open", { at: ["own"], title: "Colour", agenda: [mO.path], who: { pubs: [myId.pubHex, peer.id.pubHex] }, rule: { pass: "half" } });
    await carryJson(phone, laptop, ["own"]); await carryJson(phone, peer, ["own"]);
    await phone.call("round.answer", { path: rO.path, matter: mO.path, act: "red" });
    await laptop.call("round.answer", { path: rO.path, matter: mO.path, act: "blue" });
    await peer.call("round.answer", { path: rO.path, matter: mO.path, act: "red" });
    await carryJson(laptop, phone, ["own"]); await carryJson(peer, phone, ["own"]);
    const gApart = await phone.call("round.get", { path: rO.path });
    ok(gApart.agenda[0].tally.passed === null && gApart.agenda[0].tally.open.includes(myId.pubHex) && gApart.agenda[0].tally.splits.length === 0,
      "own two devices answered differently while apart -> open, nobody blamed");
    await phone.call("round.answer", { path: rO.path, matter: mO.path, act: "red" });
    const gSettled = await phone.call("round.get", { path: rO.path });
    ok(gSettled.agenda[0].tally.passed === "red" && gSettled.agenda[0].tally.open.length === 0,
      "saying once more settles own two devices cleanly");

    // Restart / restored backup = new lane, zero seq reuse, no false liar proof!
    const phoneRestarted = await bootNode("phone-restarted", myId);
    await carryJson(phone, phoneRestarted, ["own"]);
    const afterRestart = await phoneRestarted.call("round.answer", { path: rO.path, matter: mO.path, act: "red" });
    await carryJson(phoneRestarted, phone, ["own"]);
    const gRestart = await phone.call("round.get", { path: rO.path });
    ok(afterRestart.line.lane !== gSettled.agenda[0].tally.open[0] && gRestart.agenda[0].tally.passed === "red" && gRestart.agenda[0].tally.splits.length === 0,
      "restart allocates a fresh lane with zero seq reuse and zero false liar proofs");
  }

  // ---- 5. 100,000-key Merkle roster + device that never saw the opening --------------------
  {
    const bigChair = await bootNode("big-chair"), bigVoter = await bootNode("big-voter"), blindDev = await bootNode("blind-dev");
    const N100K = 100000;
    const t0 = performance.now();
    // Build a real 100,000-key Merkle tree (sorted 64-hex keys including bigChair and bigVoter)
    const keys = new Array(N100K);
    keys[0] = bigChair.id.pubHex;
    keys[1] = bigVoter.id.pubHex;
    for (let i = 2; i < N100K; i++) keys[i] = i.toString(16).padStart(64, "0");
    keys.sort();
    const idxChair = keys.indexOf(bigChair.id.pubHex), idxVoter = keys.indexOf(bigVoter.id.pubHex);
    // Compute 100,000-leaf Merkle root & exact 17-step proofs in pure SHA-256 (matching LT.Pact.leafHash / merkleOk)
    const cryptoNode = await import("crypto");
    const sha = (buf) => cryptoNode.createHash("sha256").update(buf).digest();
    let lv = new Array(N100K);
    for (let i = 0; i < N100K; i++) {
      const b = Buffer.allocUnsafe(65); b[0] = 0; b.write(keys[i], 1, "utf8");
      lv[i] = sha(b);
    }
    const proofOf = (targetIdx) => [];
    const pChair = [], pVoter = [];
    let ic = idxChair, iv = idxVoter;
    while (lv.length > 1) {
      const sibC = (ic & 1) ? ic - 1 : (ic + 1 < lv.length ? ic + 1 : ic);
      pChair.push({ side: (ic & 1) ? "L" : "R", hash: lv[sibC].toString("hex") });
      const sibV = (iv & 1) ? iv - 1 : (iv + 1 < lv.length ? iv + 1 : iv);
      pVoter.push({ side: (iv & 1) ? "L" : "R", hash: lv[sibV].toString("hex") });
      const next = new Array(Math.ceil(lv.length / 2));
      const tmp = Buffer.allocUnsafe(65); tmp[0] = 1;
      for (let i = 0; i < lv.length; i += 2) {
        lv[i].copy(tmp, 1); (i + 1 < lv.length ? lv[i + 1] : lv[i]).copy(tmp, 33);
        next[i >> 1] = sha(tmp);
      }
      lv = next; ic >>>= 1; iv >>>= 1;
    }
    const root100k = lv[0].toString("hex");
    const buildMs = performance.now() - t0;

    // Open round with 100,000-key Merkle root directly in pact (no 100k key list in pact!)
    const mBig = await bigChair.call("matter.raise", [{ kind: "nation.bill", text: "Pass bill?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["nation"] }]);
    const rBig = await bigChair.call("round.open", {
      at: ["nation"], title: "100k Referendum", agenda: [mBig.path],
      who: { root: root100k, roster: ["nation", ".roster", "r100k"], n: N100K },
      rule: { pass: { n: 2 } },
    });
    // Attach inline 17-step Merkle proofs on the two votes so ANY device verifies without 100k chunks!
    const cBig = await LT.Pact.open(rBig.pactId, mBig.path);
    const lChair = await LT.Bond.signOwnLine(bigChair, LT.Pact.REALM, { pact: rBig.pactId, of: cBig.id, out: "yes", was: [], ts: Date.now(), proof: pChair, w: 1 });
    const lVoter = await LT.Bond.signOwnLine(bigVoter, LT.Pact.REALM, { pact: rBig.pactId, of: cBig.id, out: "yes", was: [], ts: Date.now(), proof: pVoter, w: 1 });
    await bigChair.db.writeJSON([...rBig.path, ".l", cBig.id, await LT.Pact.nameOf(lChair)], lChair);
    await bigVoter.db.writeJSON([...rBig.path, ".l", cBig.id, await LT.Pact.nameOf(lVoter)], lVoter);

    // Device that NEVER saw the opening: receives ONLY lines first -> null, then opening arrives -> immediately passes!
    await carryJson(bigChair, blindDev, ["nation"], { filter: (c) => c.path.includes("\n.l\n") });
    await carryJson(bigVoter, blindDev, ["nation"], { filter: (c) => c.path.includes("\n.l\n") });
    const beforeOpen = await blindDev.call("round.get", { path: rBig.path });
    await carryJson(bigChair, blindDev, ["nation"], { filter: (c) => !c.path.includes("\n.l\n") });
    const tDec0 = performance.now();
    const afterOpen = await blindDev.call("round.get", { path: rBig.path });
    const decMs = performance.now() - tDec0;
    ok(beforeOpen === null && afterOpen && afterOpen.of === 100000 && afterOpen.agenda[0].tally.passed === "yes" && afterOpen.agenda[0].tally.got === 2 && pChair.length === 17,
      `100,000-key Merkle roster + device that never saw opening: verified 17-step proofs in ${decMs.toFixed(1)}ms (tree=${buildMs.toFixed(0)}ms)`);
  }

  // ---- 6. Recognition (relation tags + defaults) + once-per-device carry-out of `does` + merge ----
  {
    const homeA = await bootNode("home-a"), homeB = await bootNode("home-b"), homeC = await bootNode("home-c"), outsider = await bootNode("out-x");
    await homeA.call("people.link", [homeB.id.traceid, homeB.id.pubHex, "home"]);
    await homeA.call("people.link", [homeC.id.traceid, homeC.id.pubHex, "home"]);
    // homeA sets relation-tag recognition: recognise what `home` decides about ["home", "keys"]
    const recSet = await homeA.call("round.recognise", { add: { tag: "home", about: ["home", "keys"] } });
    ok(recSet.rules.length === 1 && recSet.rules[0].tag === "home", "round.recognise stores relation-tag rule");

    // homeB & homeC open a table about ["home", "keys"] WITHOUT homeA sitting on it -> homeA STILL recognises it via tag `home`!
    let confirmCalls = 0;
    homeA._matterConfirmDoes = async () => { confirmCalls++; return true; };
    homeB._matterConfirmDoes = async () => false;
    homeC._matterConfirmDoes = async () => false;
    outsider._matterConfirmDoes = async () => false;
    const mKey = await homeB.call("matter.raise", [{
      kind: "home.key", text: "Link Carol?",
      acts: [
        { id: "yes", label: "Yes", does: { op: "people.link", params: ["carol-new@x", homeC.id.pubHex, "trusted"] } },
        { id: "no", label: "No" },
      ],
    }, { at: ["home", "keys"] }]);
    const rHome = await homeB.call("round.open", {
      at: ["home", "keys"], title: "Home key", agenda: [mKey.path],
      who: { pubs: [homeB.id.pubHex, homeC.id.pubHex] }, rule: { pass: "half" },
    });
    await carryJson(homeB, homeC, ["home", "keys"]);
    await homeB.call("matter.answer", { paths: [mKey.path], act: "yes" });
    await homeC.call("matter.answer", { paths: [mKey.path], act: "yes" });
    await carryJson(homeB, homeA, ["home", "keys"]);
    await carryJson(homeC, homeA, ["home", "keys"]);
    await sleep(40);
    const homeView = await homeA.call("round.get", { path: rHome.path });
    const cTags = await homeA.trust.tagsOf(homeC.id.pubHex);
    const done1 = homeView.agenda[0].carriedOut;
    // Re-trigger / re-sync must NOT run `does` a second time!
    await carryJson(homeB, homeA, ["home", "keys"]);
    await sleep(20);
    const merged = await homeA.call("round.merge", { path: rHome.path, matter: mKey.path });
    ok(homeView.recognised === true && homeView.recognitionWhy === "tag:home" && confirmCalls === 1 && cTags.includes("trusted") && done1 && Array.isArray(done1.basis) && done1.basis.length === 2 && merged.kept.length === 1 && merged.apart.length === 0,
      "recognised table via relation tag runs matter.does ONCE with confirmation, stores basis, and stands on LT.Pact.merge");

    // Stranger table about ["home", "keys"] is NOT recognised by homeA -> `does` NEVER runs!
    const mEvil = await outsider.call("matter.raise", [{
      kind: "home.evil", text: "Evil?",
      acts: [{ id: "yes", label: "Yes", does: { op: "people.link", params: ["evil@x", outsider.id.pubHex, "admin"] } }],
    }, { at: ["home", "keys"] }]);
    const rEvil = await outsider.call("round.open", {
      at: ["home", "keys"], title: "Evil table", agenda: [mEvil.path],
      who: { pubs: [outsider.id.pubHex] }, rule: { pass: "half" },
    });
    await outsider.call("matter.answer", { paths: [mEvil.path], act: "yes" });
    await carryJson(outsider, homeA, ["home", "keys"]);
    await sleep(30);
    const evilView = await homeA.call("round.get", { path: rEvil.path });
    const outTags = await homeA.trust.tagsOf(outsider.id.pubHex).catch(() => []);
    ok(evilView.recognised === false && confirmCalls === 1 && !outTags.includes("admin"),
      "stranger table is unrecognised -> its `does` never runs on homeA");
  }

  // ---- 6b. A promise moves keys, programs and things alike: once, kept, each; one receipt, whichever of my devices -----
  {
    const A = await bootNode("gen-a"), B = await bootNode("gen-b"), log = []; let asked = 0;
    for (const n of [A, B]) n._matterConfirmDoes = async () => { asked++; return true; };
    A.svc("lamp", { set: (p) => { log.push(p); return true; } });
    const table = async (at, does, text) => { const m = await A.call("matter.raise", [{ kind: "gen.do", text, acts: [{ id: "yes", label: "Yes", does }, { id: "no", label: "No" }] }, { at }]), r = await A.call("round.open", { at, title: text, agenda: [m.path], who: { pubs: [A.id.pubHex] }, rule: { pass: "half" } }); await A.call("matter.answer", { paths: [m.path], act: "yes" }); await sleep(60); return { m, r, c: (await A.call("round.get", { path: r.path })).agenda[0].caseId }; };
    // a thing, once
    const one = await table(["home", "lamp"], { op: "lamp.set", params: { on: true } }, "Lamp on"); await LT.Round._state(A).ready; ok(log.length === 1 && log[0].on === true && log[0]._once === one.c, "a program's own act, on no list, is done once and told its receipt");
    // a path, kept: every reader follows, and lets go when it no longer stands
    const P0 = ["hub", "gen", "tool"]; await A.db.writeText(P0, "old", { version: "1" }); await B.db.writeText(P0, "new", { version: "2" }); for (const c of await B.ledger.at(P0)) { await A.blobs.put(await B.blobs.get(c.hash)); await A.blobs.put(await B.blobs.get(c.meta)); await A.ledger.merge(Object.assign({}, c, { path: P0.join("\n") })); }
    const nw = (await B.ledger.at(P0))[0], was = await A.db.resolveText(P0), n0 = (await A.ledger.at(P0)).length, kp = await table(["hub", "gen"], { op: "db.set", params: { path: P0, hash: nw.hash, meta: nw.meta }, how: "keep" }, "Use version 2");
    ok(was === "old" && await A.db.resolveText(P0) === "new" && (await A.db.meta(P0)).version === "2" && (await A.db.inspect(P0)).best.settled && (await A.ledger.at(P0)).length === n0, "a program in Hub, kept: every reader gets the decided version, nobody's vote is written for him");
    await A.call("round.recognise", { add: { pactId: (await A.call("round.get", { path: kp.r.path })).pactId, deny: true } }); await sleep(400); ok(await A.db.resolveText(P0) === "old", "and when I no longer recognise that table, my own count is back");
    // each time, with what the event brings
    await table(["home", "door"], { op: "lamp.set", params: { who: "$who", on: true }, how: "each", on: "door.rang" }, "Light when it rings"); const a0 = asked; for (const e of [{ id: "r1", who: "mum" }, { id: "r1", who: "mum" }, { id: "r2", who: "dad" }]) A.emit("door.rang", e); await sleep(80);
    ok(log.length === 3 && log[1].who === "mum" && log[2].who === "dad" && asked === a0, "each ring once, the same ring never twice, asked once for all: " + log.length);
    // a bell without a number rings tomorrow too; a condition is part of what is listened for, and an old device hears nothing
    const now0 = Date.now, rang = (n, e) => { Date.now = () => now0() + n * 864e5; A.emit("bell.rang", e); }, c0 = log.length; await table(["home", "bell"], { op: "lamp.set", params: { bell: "$zone" }, how: "each", on: "bell.rang?zone=z2&temp<=10" }, "Warm it when z2 is cold");
    A.emit("bell.rang", { zone: "z2", temp: 9 }); A.emit("bell.rang", { zone: "z2", temp: 9 }); A.emit("bell.rang", { zone: "z1", temp: 9 }); A.emit("bell.rang", { zone: "z2", temp: 30 }); A.emit("bell.rang", { zone: "z2" }); await sleep(120); const c1 = log.length; rang(1, { zone: "z2", temp: 9 }); await sleep(120); Date.now = now0;
    const bad = await A.call("matter.raise", [{ kind: "able.do", text: "x", acts: [{ id: "yes", label: "Y", does: { op: "lamp.set", params: {}, how: "each", on: "bell.rang?zone" } }] }, { at: ["home", "bell"] }]).then(() => false, () => true);
    ok(c1 === c0 + 1 && log.length === c0 + 2 && log.at(-1).bell === "z2" && bad, "only when z2 is cold, once while it sounds, again the next day; a condition nobody can read is not signed: " + (c1 - c0) + ", " + (log.length - c0)); log.length = c0;
    // two devices of one owner
    const T = LT.Round._state(A), L1 = (A.port = A.port || {}, A.port.live = A.port.live || {}), old = L1._authedPeers; L1._authedPeers = () => [{ pub: A.id.pubHex, authed: true, send: () => true }]; A._deviceId = "zz"; const home = [...A.trust.activityHome(), "pact-done"];
    const off = A.db.watch("", (p) => { const q = String(p).split("\n"); if (q.length === home.length + 2 && q[home.length] && q.at(-1) === "zz") A.db.writeJSON([...home, q[home.length], "aa"], { ts: Date.now() }).then(() => A.db.writeJSON([...home, q[home.length]], { caseId: q[home.length], dev: "aa", ts: Date.now() })); });
    const two = await table(["home", "lamp2"], { op: "lamp.set", params: { on: false } }, "Lamp off"); await sleep(2200); off(); L1._authedPeers = old; ok(log.length === 3 && T.done.get(two.c) && T.done.get(two.c).dev === "aa", "my other device took its turn and left a receipt: this one does not do it again");
    ok(/only db.set/.test(await A.call("matter.raise", [{ kind: "gen.do", text: "x", acts: [{ id: "a", label: "a", does: { op: "lamp.set", how: "keep" } }] }, { at: ["home"] }]).catch((e) => e.message)), "what cannot be kept says so");
  }

  // ---- 7. Speed of round.list with 2,000 rounds -------------------------------------------
  {
    const bench = await bootNode("bench2k-after");
    const mb = await bench.call("matter.raise", [{ kind: "b.q", text: "Q?", acts: [{ id: "yes", label: "Y" }, { id: "no", label: "N" }] }, { at: ["b2k"] }]);
    const p1 = await LT.Pact.make({ about: ["b2k"], who: [bench.id.pubHex, "1".repeat(64), "2".repeat(64)], n: 2 });
    const s = LT.Round._state(bench);
    for (let i = 0; i < 2000; i++) {
      const id = i.toString(16).padStart(64, "0");
      const p = ["b2k", "r" + (i % 10), ".round", id];
      const doc = { v: "eus.round/2", pactId: p1.id, pact: p1.pact, title: "R " + i, agenda: [mb.path], rule: { pass: "half", by: "person" }, seats: [], opens: 1700000000000 + i, closes: 0, chair: bench.id.pubHex, salt: String(i), ts: 1700000000000 + i };
      s.rounds.set(p.join("\n"), { path: p, at: ["b2k", "r" + (i % 10)], id, doc, author: bench.id.pubHex, readOnly: false });
    }
    const t0 = performance.now();
    const list1 = await bench.call("round.list", {});
    const dt1 = performance.now() - t0;
    const t1 = performance.now();
    const list2 = await bench.call("round.list", {});
    const dt2 = performance.now() - t1;
    ok(list1.length === 2000 && list2.length === 2000 && dt1 < 150 && dt2 < 50,
      `round.list with 2,000 rounds: first=${dt1.toFixed(1)}ms, cached=${dt2.toFixed(1)}ms (before was 92.3ms)`);
    console.log(`  [bench] round.list(2000) first=${dt1.toFixed(1)}ms cached=${dt2.toFixed(1)}ms`);
  }

  console.log(`\nround: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
