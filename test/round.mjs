// node test/round.mjs — complete round test suite:
// 1) ALL RULE cases (half + tie, two-thirds, all, {pass:{n}}, min:{n|share}, each, weight:<named>, quiet yes|no|none)
// 2) Full single-level lifecycle (open, add, say/topic discussion, live, list, get, close minutes + dissent + answersHash)
// 3) Chair/clerk key.grant rights (with & without grants)
// 4) Strict voter rules (changed vote counts once, late answer ignored, spoofed answer ignored, 10,000 fake voters = 0)
// 5) Seated 3-level nested round (counted | claimed | contradicting | missing, anchored chair grants,
//    made-up child ignored, two results -> core/rule.js `once` proof, swapped roll)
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const R = LT.Round;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String((e && e.message) || e); } };

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

async function carryJson(from, to, prefix) {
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
  const payload = JSON.parse(JSON.stringify(wire));
  for (const item of payload) {
    for (const [, b64] of Object.entries(item.blobs)) {
      await to.blobs.put(Uint8Array.from(Buffer.from(b64, "base64")));
    }
    await to.ledger.merge(item.c);
  }
}

async function main() {
  // ---- 1. ALL RULE evaluation cases --------------------------------------------------------
  ok(R.evaluateRule({ pass: "half", by: "person", quiet: "none" }, { yes: 3, no: 2 }, 5, 5, false).passed === "yes", "half: 3/5 passes");
  ok(R.evaluateRule({ pass: "half", by: "person", quiet: "none" }, { yes: 2, no: 2 }, 4, 4, false).passed === null, "half: 2/4 tie fails");
  ok(R.evaluateRule({ pass: "two-thirds", by: "person", quiet: "none" }, { yes: 4, no: 2 }, 6, 6, false).passed === "yes", "two-thirds: 4/6 passes");
  ok(R.evaluateRule({ pass: "two-thirds", by: "person", quiet: "none" }, { yes: 3, no: 3 }, 6, 6, false).passed === null, "two-thirds: 3/6 fails");
  ok(R.evaluateRule({ pass: "all", by: "person", quiet: "none" }, { yes: 4 }, 4, 5, false).passed === null, "all: 4/5 with 1 missing fails");
  ok(R.evaluateRule({ pass: "all", by: "person", quiet: "none" }, { yes: 5 }, 5, 5, false).passed === "yes", "all: 5/5 passes");
  ok(R.evaluateRule({ pass: { n: 2 }, min: { n: 3 }, by: "person" }, { yes: 2 }, 2, 5, false).passed === null, "pass:{n:2} blocked by min:{n:3} quorum");
  ok(R.evaluateRule({ pass: { n: 2 }, min: { n: 3 }, by: "person" }, { yes: 2, no: 1 }, 3, 5, false).passed === "yes", "pass:{n:2} passes once min:{n:3} quorum met");
  ok(R.evaluateRule({ pass: { n: 2 }, min: { share: 0.5 }, by: "person" }, { yes: 2 }, 2, 6, false).passed === null, "min:{share:0.5} blocks pass below 50% turnout");
  ok(R.evaluateRule({ pass: { n: 2 }, min: { share: 0.5 }, by: "person" }, { yes: 2, no: 1 }, 3, 6, false).passed === "yes", "min:{share:0.5} passes at 50% turnout");
  ok(R.evaluateRule({ pass: "each", by: "person" }, { yes: 1, no: 1 }, 2, 3, false).passed === "each", "each: everyone's answer stands for themselves");
  ok(R.evaluateRule({ pass: "half", by: "person", quiet: "yes" }, { no: 1 }, 1, 4, true).passed === "yes", "quiet:'yes' counts missing as yes on close");
  ok(R.evaluateRule({ pass: "half", by: "person", quiet: "no" }, { yes: 1 }, 1, 4, true).passed === "no", "quiet:'no' counts missing as no on close");
  ok(R.evaluateRule({ pass: "half", by: "person", quiet: "none" }, { yes: 1 }, 1, 4, true).passed === null, "quiet:'none' leaves missing uncounted");
  ok(R.evaluateRule({ pass: { n: 2 }, by: "person" }, { yes: 2, no: 2 }, 4, 4, false).passed === null, "tie at threshold does not pass");

  // ---- 2. Single-level lifecycle: add, topic discussion, live, weighted voting, chair/clerk, strict voter rules ----
  const chair = await bootNode("r-chair");
  const p1 = await bootNode("r-p1");
  const p2 = await bootNode("r-p2");
  const stranger = await bootNode("r-stranger");
  const mallory = await bootNode("r-mallory");
  const eligPubs = [chair.id.pubHex, p1.id.pubHex, p2.id.pubHex];

  const m1 = await chair.call("matter.raise", [{
    kind: "harbour.gate", text: "Keep harbour gate lit until midnight?",
    facts: [{ k: "hours", v: "20:00-24:00", t: "text" }],
    acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
  }, { at: ["hub", "world", "harbour"] }]);

  const closesAt = Date.now() + 3000;
  const rnd = await chair.call("round.open", {
    at: ["hub", "world", "harbour"],
    title: "Harbour evening lighting",
    agenda: [m1.path],
    who: { pubs: eligPubs },
    rule: { pass: "half", by: "person", quiet: "none" },
    closes: closesAt,
  });
  ok(rnd && rnd.path.includes(".round"), "round.open creates round at <realm>/.round/<id>");

  // Add second matter, post topic discussion, attach live room
  const m2 = await chair.call("matter.raise", [{ kind: "harbour.bench", text: "Add benches?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["hub", "world", "harbour"] }]);
  await chair.call("round.add", { path: rnd.path, matter: m2.path });
  await chair.call("round.say", { path: rnd.path, text: "Solar lamps cut wiring cost." });
  const lv = await chair.call("round.live", { path: rnd.path, dry: true });
  ok(lv && lv.room === "round-" + rnd.id, "round.live attaches media room");

  for (const n of [p1, p2, stranger, mallory]) await carryJson(chair, n, ["hub", "world", "harbour"]);

  // Non-chair/non-clerk rejected on both round.add AND round.close
  ok((await throws(() => p1.call("round.add", { path: rnd.path, matter: m2.path }))).includes("chair"), "non-chair rejected on round.add");
  ok((await throws(() => p1.call("round.close", { path: rnd.path }))).includes("chair"), "non-chair rejected on round.close");

  // p1 changes vote before closing ("no" -> "yes", counts once); chair votes "yes"; p2 votes late (ignored); stranger & mallory spoof!
  await p1.call("matter.answer", { paths: [m1.path], act: "no", note: "first thought" });
  await sleep(10);
  await p1.call("matter.answer", { paths: [m1.path], act: "yes", note: "changed mind" });
  await chair.call("matter.answer", { paths: [m1.path], act: "yes", note: "safe walk" });
  await p2.db.writeJSON([...m1.path, ".r", p2.id.pubHex], { act: "no", args: {}, note: "too late", ts: closesAt + 5000 }, null, { claimTs: closesAt + 5000 });
  await stranger.call("matter.answer", { paths: [m1.path], act: "no" });
  await mallory.db.writeJSON([...m1.path, ".r", p1.id.pubHex], { act: "no", args: {}, ts: closesAt - 100 });

  // Inject 10,000 fake non-eligible voter claims -> must contribute 0!
  const fakeHash = await chair.blobs.putJSON({ act: "no", args: {}, ts: closesAt - 50 });
  const fakeBase = [...m1.path, ".r"].join("\n");
  for (let i = 0; i < 10_000; i++) {
    const fPub = (i + 1).toString(16).padStart(8, "0").repeat(8);
    await chair.ledger.tree.set(fakeBase + "\n" + fPub + "\n\u0001" + fPub, { hash: fakeHash, meta: "", ts: closesAt - 50, sig: "00".repeat(64) });
  }
  for (const n of [p1, p2, stranger, mallory]) await carryJson(n, chair, ["hub", "world", "harbour"]);

  const rLive = await chair.call("round.get", { path: rnd.path });
  const t1 = rLive.agenda[0].tally;
  ok(rLive.state === "live" && rLive.said.length === 1 && rLive.discussion.length === 1, "round.get includes live state and topic discussion");
  ok(t1.for.yes === 2 && !t1.for.no && t1.got === 2 && t1.of === 3 && t1.missing === 1 && t1.passed === "yes",
    "changed vote counts once, late vote ignored, stranger & spoof & 10,000 fake voters contribute 0");

  // Clerk with key.grant({ role: "clerk" }) CAN call round.add AND round.close (with dissent + minutes!)
  const clerkGrant = await chair.call("key.grant", { to: p1.id.pubHex, tid: "r-p1@x", role: "clerk", on: ["hub/world/harbour"], can: ["*"] });
  await p1.call("key.anchor", { pub: chair.id.pubHex, tid: "r-chair@x" });
  await p1.call("key.keep", { token: clerkGrant.token });
  const m3 = await chair.call("matter.raise", [{ kind: "harbour.sign", text: "Add pier sign?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["hub", "world", "harbour"] }]);
  // Vote on m2 so dissent note is recorded in minutes
  await chair.call("matter.answer", { paths: [m2.path], act: "yes" });
  await p1.call("matter.answer", { paths: [m2.path], act: "yes" });
  await p2.call("matter.answer", { paths: [m2.path], act: "no", note: "too narrow" });
  await carryJson(chair, p1, ["hub", "world", "harbour"]);
  await carryJson(p2, p1, ["hub", "world", "harbour"]);
  await p1.call("round.add", { path: rnd.path, matter: m3.path });
  ok((await p1.call("round.get", { path: rnd.path })).agenda.length === 3, "key-granted clerk can add agenda items");
  const minutes = await p1.call("round.close", { path: rnd.path, next: "Install lamps next week" });
  ok(minutes.v === "eus.round.result/1" && minutes.items[0].outcome === "yes" && minutes.items[1].dissent.length === 1 && minutes.items[1].dissent[0].note === "too narrow" && /^[0-9a-f]{64}$/.test(minutes.items[0].answersHash) && minutes.line && minutes.line.seq === 1,
    "clerk closes round -> signed minutes with outcome, dissent note, answersHash, next step, and rule.js once line");

  // Weighted voting (`by: "weight:shares"`)
  const mW = await chair.call("matter.raise", [{ kind: "coop.split", text: "Split surplus?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["hub", "coop"] }]);
  const rW = await chair.call("round.open", {
    at: ["hub", "coop"], title: "Coop share vote", agenda: [mW.path],
    who: { pubs: eligPubs, weights: { [chair.id.pubHex]: 4, [p1.id.pubHex]: 1, [p2.id.pubHex]: 1 } },
    rule: { pass: "half", by: "weight:shares" },
  });
  for (const n of [p1, p2]) await carryJson(chair, n, ["hub", "coop"]);
  await chair.call("matter.answer", { paths: [mW.path], act: "yes" }); // weight 4
  await p1.call("matter.answer", { paths: [mW.path], act: "no" });     // weight 1
  await p2.call("matter.answer", { paths: [mW.path], act: "no" });     // weight 1
  for (const n of [p1, p2]) await carryJson(n, chair, ["hub", "coop"]);
  const wTally = (await chair.call("round.get", { path: rW.path })).agenda[0].tally;
  ok(wTally.for.yes === 4 && wTally.for.no === 2 && wTally.of === 6 && wTally.passed === "yes",
    "by:'weight:shares' applies named weights accurately (4 vs 2 of 6)");

  // ---- 3. Seated 3-level nested round + claimed / anchored / recomputed + hostile nesting --
  const wChair = await bootNode("w3-chair");
  const cAChair = await bootNode("cA-chair");
  const cBChair = await bootNode("cB-chair");
  const fakeChair = await bootNode("fake-chair");
  const citizens = [];
  for (let i = 0; i < 12; i++) citizens.push(await bootNode("c3-" + i));
  const obsWithBallots = await bootNode("obs-ballots");
  const obsNoBallots = await bootNode("obs-noballots");

  const globalMatter = await wChair.call("matter.raise", [{
    kind: "earth.charter", text: "Adopt harbour charter v2?",
    acts: [{ id: "yes", label: "Adopt" }, { id: "no", label: "Hold" }],
  }, { at: ["hub", "earth"] }]);

  const wardSpecs = [
    { id: "w1", city: "cityA", at: ["hub", "earth", "cityA", "w1"], group: citizens.slice(0, 3), votes: ["yes", "yes", "no"] },
    { id: "w2", city: "cityA", at: ["hub", "earth", "cityA", "w2"], group: citizens.slice(3, 6), votes: ["yes", "yes", "yes"] },
    { id: "w1", city: "cityB", at: ["hub", "earth", "cityB", "w1"], group: citizens.slice(6, 9), votes: ["yes", "yes", "no"] },
    { id: "w2", city: "cityB", at: ["hub", "earth", "cityB", "w2"], group: citizens.slice(9, 12), votes: ["yes", "no", "yes"] },
  ];

  const rCityA = await cAChair.call("round.open", {
    at: ["hub", "earth", "cityA"], title: "City A", agenda: [globalMatter.path], rule: { pass: "half", by: "realm" },
    seats: wardSpecs.filter((w) => w.city === "cityA").map((w) => ({ id: w.id, at: w.at, chair: w.group[0].id.pubHex, roll: w.group.map((c) => c.id.pubHex) })),
  });
  const rCityB = await cBChair.call("round.open", {
    at: ["hub", "earth", "cityB"], title: "City B", agenda: [globalMatter.path], rule: { pass: "half", by: "realm" },
    seats: wardSpecs.filter((w) => w.city === "cityB").map((w) => ({ id: w.id, at: w.at, chair: w.group[0].id.pubHex, roll: w.group.map((c) => c.id.pubHex) })),
  });
  const rWorld = await wChair.call("round.open", {
    at: ["hub", "earth"], title: "World Charter", agenda: [globalMatter.path], rule: { pass: "half", by: "realm" },
    seats: [
      { id: "cityA", at: ["hub", "earth", "cityA"], round: rCityA.path, chair: cAChair.id.pubHex, rollHash: rCityA.seatsHash },
      { id: "cityB", at: ["hub", "earth", "cityB"], round: rCityB.path, chair: cBChair.id.pubHex, rollHash: rCityB.seatsHash },
    ],
  });
  ok(rWorld.seatsHash && /^[0-9a-f]{64}$/.test(rWorld.seatsHash), "parent round fixes and hashes child seats");

  const wardMeta = [];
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
      await w.group[i].call("matter.answer", { paths: [globalMatter.path], act: w.votes[i] });
      await carryJson(w.group[i], lead, ["hub", "earth"]);
    }
    await lead.call("round.close", { path: wr.path });
    wardMeta.push({ w, wr, lead });
  }

  for (const { w, lead } of wardMeta) {
    const cNode = w.city === "cityA" ? cAChair : cBChair;
    await carryJson(wChair, cNode, ["hub", "earth"]);
    await carryJson(lead, cNode, w.at);
    for (const c of w.group) await carryJson(c, cNode, ["hub", "earth"]);
  }
  const resCityA = await cAChair.call("round.close", { path: rCityA.path });
  const resCityB = await cBChair.call("round.close", { path: rCityB.path });
  ok(resCityA.items[0].outcome === "yes" && resCityB.items[0].outcome === "yes", "Level-2 City A & City B pass yes");

  await carryJson(cAChair, wChair, ["hub", "earth", "cityA"]);
  await carryJson(cBChair, wChair, ["hub", "earth", "cityB"]);
  for (const c of citizens) await carryJson(c, wChair, ["hub", "earth"]);
  for (const { w, lead } of wardMeta) await carryJson(lead, wChair, w.at);
  const resWorld = await wChair.call("round.close", { path: rWorld.path });
  ok(resWorld.items[0].outcome === "yes" && resWorld.items[0].got === 2, "Level-3 World passes yes (2/2 seated cities)");

  // Observer WITH ballots recomputes all 3 levels -> counted
  await carryJson(wChair, obsWithBallots, ["hub", "earth"]);
  const obsW1 = await obsWithBallots.call("round.get", { path: rWorld.path });
  ok(obsW1.kids.every((k) => k.status === "counted") && obsW1.agenda[0].tally.passed === "yes" && obsW1.agenda[0].tally.answersHash === resWorld.items[0].answersHash,
    "observer with ballots recomputes 3-level nested round -> all seats counted");
  ok((await obsWithBallots.call("round.list", { at: ["hub", "earth"] })).length === 7, "round.list sees all 7 nested rounds");

  // Observer WITHOUT ballots or anchor -> claimed (not counted); anchoring chair grant -> counted
  await carryJson(wChair, obsNoBallots, ["hub", "earth", ".ask"]);
  await carryJson(wChair, obsNoBallots, ["hub", "earth", ".round"]);
  await carryJson(cAChair, obsNoBallots, ["hub", "earth", "cityA", ".round"]);
  await carryJson(cBChair, obsNoBallots, ["hub", "earth", "cityB", ".round"]);
  const obsClaimed = await obsNoBallots.call("round.get", { path: rWorld.path });
  ok(obsClaimed.kids.every((k) => k.status === "claimed") && obsClaimed.agenda[0].tally.got === 0 && obsClaimed.agenda[0].tally.passed === null,
    "observer without ballots or anchor marks child seats 'claimed' and does NOT count them");

  const gA = await wChair.call("key.grant", { to: cAChair.id.pubHex, tid: "cA-chair@x", role: "chair", on: ["hub/earth/cityA"] });
  const gB = await wChair.call("key.grant", { to: cBChair.id.pubHex, tid: "cB-chair@x", role: "chair", on: ["hub/earth/cityB"] });
  await obsNoBallots.call("key.anchor", { pub: wChair.id.pubHex, tid: "w3-chair@x" });
  await obsNoBallots.call("key.keep", { token: gA.token });
  await obsNoBallots.call("key.keep", { token: gB.token });
  const obsAnchored = await obsNoBallots.call("round.get", { path: rWorld.path });
  ok(obsAnchored.kids.every((k) => k.status === "counted") && obsAnchored.agenda[0].tally.passed === "yes",
    "anchoring chair key grants counts child seats without needing leaf ballots");

  // Hostile nesting: made-up unseated child ignored
  await carryJson(wChair, fakeChair, ["hub", "earth"]);
  const rFake = await fakeChair.call("round.open", {
    at: ["hub", "earth", "fakeCity"], title: "Invented City", agenda: [globalMatter.path],
    who: { pubs: [fakeChair.id.pubHex] }, rule: { pass: "half", by: "person" }, up: rWorld.path,
  });
  await fakeChair.call("matter.answer", { paths: [globalMatter.path], act: "no" });
  await fakeChair.call("round.close", { path: rFake.path });
  await carryJson(fakeChair, obsWithBallots, ["hub", "earth", "fakeCity"]);
  const afterFake = await obsWithBallots.call("round.get", { path: rWorld.path });
  ok(afterFake.kids.length === 2 && !afterFake.kids.some((k) => k.seat === "fakeCity"), "made-up unseated child realm ignored");

  // Hostile nesting: two different results for one seat -> contradicting + rule.js `once` proof
  const parentContra = await bootNode("contra-parent");
  const badChair = await bootNode("bad-chair");
  const cVoter = await bootNode("c-voter");
  const mContra = await parentContra.call("matter.raise", [{ kind: "c.q", text: "Q?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["hub", "contra"] }]);
  const rParentC = await parentContra.call("round.open", {
    at: ["hub", "contra"], title: "Parent", agenda: [mContra.path], rule: { pass: "half", by: "realm" },
    seats: [{ id: "s1", at: ["hub", "contra", "s1"], chair: badChair.id.pubHex, roll: [badChair.id.pubHex, cVoter.id.pubHex] }],
  });
  await carryJson(parentContra, badChair, ["hub", "contra"]);
  await carryJson(parentContra, cVoter, ["hub", "contra"]);
  const rBad = await badChair.call("round.open", {
    at: ["hub", "contra", "s1"], title: "Seat 1", agenda: [mContra.path],
    who: { pubs: [badChair.id.pubHex, cVoter.id.pubHex] }, rule: { pass: "half", by: "person" }, up: rParentC.path,
  });
  await badChair.call("matter.answer", { paths: [mContra.path], act: "yes" });
  await cVoter.call("matter.answer", { paths: [mContra.path], act: "yes" });
  await carryJson(cVoter, badChair, ["hub", "contra"]);
  const res1 = await badChair.call("round.close", { path: rBad.path });
  await sleep(10);
  const badLine2 = Object.assign({}, res1.line, { body: { hash: "ff".repeat(32) } });
  badLine2.sig = LT.U.hex(await badChair.id.sign(LT.Rule.linePayload(badLine2)));
  const res2 = Object.assign({}, res1, { closedAt: Date.now() + 50, items: [Object.assign({}, res1.items[0], { outcome: "no", for: { no: 2 } })], resultDigest: "ff".repeat(32), line: badLine2 });
  await carryJson(badChair, parentContra, ["hub", "contra", "s1"]);
  await badChair.db.writeJSON([...rBad.path, ".result"], res2, null, { claimTs: Date.now() + 50 });
  await carryJson(badChair, parentContra, ["hub", "contra", "s1"]);
  await sleep(40);
  const pContraView = await parentContra.call("round.get", { path: rParentC.path });
  const kidS1 = pContraView.kids[0];
  ok(kidS1.status === "contradicting" && pContraView.agenda[0].tally.got === 0 && kidS1.proof && kidS1.proof.v === 1,
    "two different results for one seat -> contradicting, counts as 0, attaches core/rule.js once proof");
  const proofCheck = kidS1.proof ? LT.Rule.evalCheck(LT.Rule.SHIPPED_RULE, 0, kidS1.proof.lines) : null;
  ok(proofCheck && proofCheck.violated === true, "contradiction proof verified by core/rule.js once check");

  // Hostile nesting: swapped voter roll -> contradicting, counts as 0
  const parentSwap = await bootNode("swap-parent");
  const swapChair = await bootNode("swap-chair");
  const imposter = await bootNode("imposter");
  const mSwap = await parentSwap.call("matter.raise", [{ kind: "s.q", text: "Swap?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["hub", "swap"] }]);
  const rParentS = await parentSwap.call("round.open", {
    at: ["hub", "swap"], title: "Swap Parent", agenda: [mSwap.path], rule: { pass: "half", by: "realm" },
    seats: [{ id: "s1", at: ["hub", "swap", "s1"], chair: swapChair.id.pubHex, roll: [swapChair.id.pubHex, cVoter.id.pubHex] }],
  });
  await carryJson(parentSwap, swapChair, ["hub", "swap"]);
  await carryJson(parentSwap, imposter, ["hub", "swap"]);
  const rSwapped = await swapChair.call("round.open", {
    at: ["hub", "swap", "s1"], title: "Swapped Seat", agenda: [mSwap.path],
    who: { pubs: [swapChair.id.pubHex, imposter.id.pubHex] }, rule: { pass: "half", by: "person" }, up: rParentS.path,
  });
  await swapChair.call("matter.answer", { paths: [mSwap.path], act: "yes" });
  await imposter.call("matter.answer", { paths: [mSwap.path], act: "yes" });
  await carryJson(imposter, swapChair, ["hub", "swap"]);
  await swapChair.call("round.close", { path: rSwapped.path });
  await carryJson(swapChair, parentSwap, ["hub", "swap", "s1"]);
  await carryJson(imposter, parentSwap, ["hub", "swap"]);
  await sleep(40);
  const pSwapView = await parentSwap.call("round.get", { path: rParentS.path });
  ok(pSwapView.kids[0].status === "contradicting" && /roll/.test(pSwapView.kids[0].reason) && pSwapView.agenda[0].tally.got === 0,
    "swapped voter roll caught as contradicting and counts as 0");

  console.log(`\nround: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
