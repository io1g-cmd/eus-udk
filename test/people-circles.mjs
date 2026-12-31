// node test/people-circles.mjs — tests for Items 1-5:
// 1. Circles at scale (merge, nested, bulk move, per-person exceptions, persistent multi-step
//    undo/redo across reload, preview, JSON/CSV import/export, 100k contacts / 2k circles bench)
// 2. Foreign policy read model (relation.stance) & single-call relation.set
// 3. Verifiable Merkle electorate for tables > 500 seats (round.roster, round.proof, verifyProof)
// 4. Realm owner's register of accepted programs (layer.programs/acceptProgram/revokeProgram + round unaccepted flag)
// 5. Official core social.* commands (profile, send, mute, pin, block, groups) + gate & catalog docs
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
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js", "core/gate.js", "core/sandbox.js", "core/parts.js", "core/mi.js",
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js", "core/matter.js", "core/round.js", "core/layer.js", "core/relation.js", "core/relate.js", "core/social.js", "core/action.js", "core/sense.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const pubOf = (i) => (Math.imul(i + 1, 2654435761) >>> 0).toString(16).padStart(8, "0").repeat(8);
const nowPerf = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

async function copyLedgerPrefix(src, dst, prefix) {
  await src.ledger.each(prefix, async (c) => {
    if (c.meta) { const mb = await src.blobs.get(c.meta); if (mb) await dst.blobs.put(mb); }
    if (c.hash) { const bb = await src.blobs.get(c.hash); if (bb) await dst.blobs.put(bb); }
    await dst.ledger.merge(c);
  });
}

async function testItem1And2CirclesAndStance() {
  const k = await bootNode("pc-item12");
  const alice = { tid: "alice@x", pub: pubOf(1) };
  const bob = { tid: "bob@x", pub: pubOf(2) };
  const carol = { tid: "carol@x", pub: pubOf(3) };
  const dave = { tid: "dave@x", pub: pubOf(4) };

  await k.call("people.set", [alice.tid, alice.pub, ["eng"]]);
  await k.call("people.set", [bob.tid, bob.pub, ["eng"]]);
  await k.call("people.set", [carol.tid, carol.pub, ["sales"]]);
  await k.call("people.set", [dave.tid, dave.pub, ["legacy"]]);

  // 1a. Nested circle: org contains ["eng", "sales"]
  await k.call("relation.circle", { tag: "org", contains: ["eng", "sales"] });
  await k.call("relation.set", { circle: "org", at: ["topic"], mode: "E", freq: 1800, body: "L", voice: "O" });
  const stAlice = await k.call("relation.stance", { who: alice.pub, at: ["topic"] });
  ok(stAlice.realms[0].mode === "E" && stAlice.realms[0].they.read && stAlice.realms[0].they.write
    && stAlice.realms[0].why.kind === "nested" && stAlice.realms[0].why.tag === "org",
    "nested circle 'org' grants terms to 'eng' member Alice with why.kind='nested'");

  // Cycle check on nested circles
  let cycErr = false;
  try { await k.call("relation.circle", { tag: "eng", contains: ["org"] }); } catch { cycErr = true; }
  ok(cycErr, "nested circle rejects self-cycle eng -> org -> eng");

  // 1b. Per-person exception (restricting Alice ONLY on ["topic"] to Nothing while Bob keeps org's E!)
  const dryEx = await k.call("relation.set", { who: alice.pub, at: ["topic"], mode: null, dry: true });
  ok(dryEx.preview && dryEx.preview.lose.people === 1 && dryEx.stance.wouldChange.diff.length === 1,
    "per-person exception dry preview shows exact lose=1 diff");

  const exBatch = await k.call("relation.set", { who: alice.pub, at: ["topic"], mode: null });
  ok(!!exBatch.batch, "relation.set per-person exception returns undoable batch");
  const stAliceEx = await k.call("relation.stance", { who: alice.pub, at: ["topic"] });
  const stBobKeep = await k.call("relation.stance", { who: bob.pub, at: ["topic"] });
  const polAlice = await k.trust.policyFor(alice.pub);
  const polBob = await k.trust.policyFor(bob.pub);
  const topicA = polAlice.paths.find((x) => x.path === "topic");
  const topicB = polBob.paths.find((x) => x.path === "topic");
  ok(stAliceEx.realms[0].mode === null && stAliceEx.realms[0].exception === true && stAliceEx.realms[0].why.kind === "exception"
    && topicA && topicA.cut === true,
    "per-person exception blocks Alice on topic in both stance and Trust.policyFor");
  ok(stBobKeep.realms[0].mode === "E" && topicB && !topicB.cut && topicB.mode === "E",
    "Bob in same circle keeps org's E law untouched");

  // Clear Alice's exception back to her circles
  await k.call("relation.set", { who: alice.pub, at: ["topic"], clear: true });
  const stAliceBack = await k.call("relation.stance", { who: alice.pub, at: ["topic"] });
  ok(stAliceBack.realms[0].mode === "E" && !stAliceBack.realms[0].exception, "clearing per-person exception restores circle terms");

  // 1c. Merge circles: merge "legacy" into "sales" (with law migration & preview!)
  await k.call("relation.set", { circle: "legacy", at: ["store"], mode: "S", freq: 3600 });
  const mergeDry = await k.call("relation.circle", { tag: "legacy", mergeInto: "sales", dry: true });
  const mergePrev = await k.call("relation.preview", { changes: mergeDry.changes });
  ok(mergeDry.changes.length >= 2 && mergePrev && typeof mergePrev.gain.people === "number", "merge dry + preview computes exact effect");
  const mRes = await k.call("relation.circle", { tag: "legacy", mergeInto: "sales" });
  ok(!!mRes.batch && mRes.into === "sales", "merge legacy -> sales applied");
  const daveTags = await k.trust.tagsOf(dave.pub);
  const salesStore = await k.call("relation.stance", { circle: "sales", at: ["store"] });
  ok(daveTags.includes("sales") && !daveTags.includes("legacy") && daveTags.includes("org") && salesStore.realms[0].mode === "S",
    "merged member Dave moved to sales (+ nested org) and legacy's store law migrated to sales");

  // 1d. Bulk move people between circles: move Bob from eng -> sales
  const mvRes = await k.call("relation.circle", { move: [bob.pub], from: "eng", to: "sales" });
  ok(!!mvRes.batch && mvRes.moved === 1, "bulk move Bob eng -> sales succeeded");
  const bobTags = await k.trust.tagsOf(bob.pub);
  ok(bobTags.includes("sales") && !bobTags.includes("eng"), "Bob is now in sales and no longer in eng");

  // 1e. Multi-step undo & redo surviving reload!
  const hist1 = await k.call("relation.history", {});
  ok(hist1.undo.length >= 3, "history tracks multiple undoable batches (" + hist1.undo.length + ")");
  // Simulate full reload by clearing in-memory undo/redo maps (local storage persists!)
  const rs = await LT.Relation.ensureIndex(k);
  rs.undo.clear(); rs.redo.clear(); rs.undoOrder = []; rs.redoOrder = []; rs.undoLoaded = false;

  await k.call("relation.undo", {}); // undo Bob move!
  const bobUndone = await k.trust.tagsOf(bob.pub);
  ok(bobUndone.includes("eng") && !bobUndone.includes("sales"), "multi-step undo after simulated reload reverted Bob move");

  await k.call("relation.undo", {}); // undo legacy->sales merge!
  const daveUndone = await k.trust.tagsOf(dave.pub);
  ok(daveUndone.includes("legacy") && !daveUndone.includes("sales"), "second undo step after reload reverted legacy->sales merge");

  await k.call("relation.redo", {}); // redo legacy->sales merge!
  const daveRedone = await k.trust.tagsOf(dave.pub);
  ok(daveRedone.includes("sales") && !daveRedone.includes("legacy"), "redo re-applied legacy->sales merge");

  await k.call("relation.redo", {}); // redo Bob move!
  const bobRedone = await k.trust.tagsOf(bob.pub);
  ok(bobRedone.includes("sales") && !bobRedone.includes("eng"), "second redo step re-applied Bob move");

  // 1f. Import / Export JSON & CSV
  const expJson = await k.call("relation.export", { tag: "sales", format: "json" });
  const expCsv = await k.call("relation.export", { tag: "sales", format: "csv" });
  ok(expJson.count === 3 && expCsv.csv.split("\n").length === 4, `export JSON (${expJson.count}) & CSV work`);
  const eve = { tid: "eve@x", pub: pubOf(5) };
  const impCsv = `pub,tid,name,tags\n${eve.pub},${eve.tid},Eve,sales\n${alice.pub},${alice.tid},Alice,sales`;
  const impDry = await k.call("relation.import", { tag: "vip", csv: impCsv, dry: true });
  ok(impDry.changes.length === 2, "import dry returns 2 member changes");
  await k.call("relation.import", { tag: "vip", csv: impCsv, mode: "replace" });
  const vipExp = await k.call("relation.export", { tag: "vip" });
  ok(vipExp.count === 2 && vipExp.members.some((m) => m.pub === eve.pub), "CSV import populates vip circle");
}

async function testItem1Scale100k2k() {
  const k = await bootNode("pc-scale");
  const N = 100000;
  const C = 2000;
  const contacts = new Array(N);
  for (let i = 0; i < N; i++) {
    contacts[i] = { pub: pubOf(10000 + i), tid: "u" + i + "@org", tags: ["c" + (i % C), i % 10 === 0 ? "allstaff" : "c" + ((i + 7) % C)] };
  }
  const policy = { topic: ["E:3600:L:O:allstaff", "S:86400:D:O:c0"], hub: ["E:3600:L:O:c1"] };

  const tLoad0 = nowPerf();
  const loadRes = await LT.Relation.loadBulk(k, { contacts, vouches: [], policy });
  const loadMs = nowPerf() - tLoad0;

  const tStance0 = nowPerf();
  const stRes = await k.call("relation.stance", { who: contacts[0].pub, at: [["topic"], ["hub"]] });
  const stanceMs = nowPerf() - tStance0;

  const tPrev0 = nowPerf();
  const prevRes = await k.call("relation.preview", { changes: [{ path: ["topic"], tag: "c0", keep: true, patch: { mode: "E", freq: 600 } }] });
  const prevMs = nowPerf() - tPrev0;

  const tMergeDry0 = nowPerf();
  const mdRes = await k.call("relation.circle", { tag: "c1", mergeInto: "c0", dry: true });
  const mergeDryMs = nowPerf() - tMergeDry0;

  const tFind0 = nowPerf();
  const findRes = await k.call("relation.find", { q: "u9999", where: { tags: ["c1999"] }, limit: 20 });
  const findMs = nowPerf() - tFind0;

  console.log(`scale 100k contacts / 2k circles: load=${loadMs.toFixed(1)}ms (maxSlice=${loadRes.maxSliceMs.toFixed(1)}ms) stance=${stanceMs.toFixed(2)}ms preview=${prevMs.toFixed(2)}ms mergeDry=${mergeDryMs.toFixed(2)}ms find=${findMs.toFixed(2)}ms`);
  ok(loadRes.contacts === N && loadRes.tags >= C, `loaded ${N} contacts across ${loadRes.tags} circles`);
  ok(stRes.realms[0].mode === "E" && stanceMs < 30, `stance at 100k/2k < 30ms (${stanceMs.toFixed(2)}ms)`);
  ok(prevRes.gain.people >= 40 && prevMs < 50, `preview at 100k/2k < 50ms (${prevMs.toFixed(2)}ms)`);
  ok(mdRes.changes.length === 101 && mergeDryMs < 30, `merge dry at 100k/2k < 30ms (${mergeDryMs.toFixed(2)}ms, changes=${mdRes.changes.length})`);
  ok(findRes.items.length >= 1 && findMs < 30, `find at 100k/2k < 30ms (${findMs.toFixed(2)}ms)`);
}

async function testItem3VerifiableElectorate() {
  const chair = await bootNode("elect-chair");
  const reader = await bootNode("elect-reader");
  const voterA = await bootNode("elect-va");
  const outsider = await bootNode("elect-out");
  await reader.call("people.link", [chair.id.traceid, chair.id.pubHex, "friend"]);

  // Build a circle of 620 voters (> 500!) on chair
  const pubs = [chair.id.pubHex, voterA.id.pubHex];
  for (let i = 0; i < 618; i++) pubs.push(pubOf(50000 + i));
  const tR0 = nowPerf();
  const roster = await chair.call("round.roster", { at: ["parliament"], pubs, tag: "citizens" });
  const rosterMs = nowPerf() - tR0;
  ok(roster.n === 620 && roster.chunks === 2 && /^[0-9a-f]{64}$/.test(roster.root), `signed Merkle roster for 620 voters in ${rosterMs.toFixed(1)}ms (chunks=${roster.chunks})`);

  // Open a table bound to that signed roster + one agenda matter
  const m = await chair.call("matter.raise", [{ kind: "parl.bill", text: "Pass bill?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: ["parliament"] }]);
  const rd = await chair.call("round.open", {
    at: ["parliament"], title: "Bill 101", agenda: [m.path],
    who: { tag: "citizens", roster: roster.path, root: roster.root, n: roster.n },
    rule: { pass: { n: 2 } },
  });
  ok(rd.roster && rd.rosterRoot === roster.root, "round.open binds verifiable Merkle roster");

  // Voter A and Chair vote YES; outsider votes YES (must be ignored!)
  await chair.call("matter.answer", { paths: [m.path], act: "yes" });
  await copyLedgerPrefix(chair, voterA, ["parliament"]);
  await voterA.call("matter.answer", { paths: [m.path], act: "yes" });
  await copyLedgerPrefix(chair, outsider, ["parliament"]);
  await outsider.call("matter.answer", { paths: [m.path], act: "yes" });

  // Copy round + roster + matter + votes to both chair and reader (reader has NO citizens tag in its contacts!)
  await copyLedgerPrefix(voterA, chair, ["parliament"]);
  await copyLedgerPrefix(outsider, chair, ["parliament"]);
  await copyLedgerPrefix(chair, reader, ["parliament"]);
  await copyLedgerPrefix(voterA, reader, ["parliament"]);
  await copyLedgerPrefix(outsider, reader, ["parliament"]);

  // Later join/leave to chair's citizens circle MUST NOT affect the open table!
  await chair.call("people.link", [outsider.id.traceid, outsider.id.pubHex, "citizens"]);

  const viewChair = await chair.call("round.get", { path: rd.path });
  const viewReader = await reader.call("round.get", { path: rd.path });
  ok(viewChair.of === 620 && viewReader.of === 620, `both chair & reader see exact frozen electorate of=620 (chair=${viewChair.of}, reader=${viewReader.of})`);
  ok(viewChair.here === 2 && viewReader.here === 2 && viewReader.agenda[0].tally.for.yes === 2 && viewReader.agenda[0].tally.passed === "yes",
    "tallies match identically across devices and ignore outsider vote");

  // Membership proof for voterA (valid) and outsider (invalid)
  const prOk = await reader.call("round.proof", { path: rd.path, pub: voterA.id.pubHex });
  const vfOk = await reader.call("round.verifyProof", { pub: voterA.id.pubHex, proof: prOk.proof, root: roster.root });
  const vfBad = await reader.call("round.verifyProof", { pub: outsider.id.pubHex, proof: prOk.proof, root: roster.root });
  const prOut = await reader.call("round.proof", { path: rd.path, pub: outsider.id.pubHex });
  ok(prOk.ok && prOk.proof.length === 10 && vfOk.ok === true && vfBad.ok === false && prOut.ok === false,
    `Merkle proof verified offline (steps=${prOk.proof.length}, valid=${vfOk.ok}, forged=${vfBad.ok}, outsider=${prOut.ok})`);

  // Tampering a chunk breaks verification (refuses to count tampered roster!)
  const tamperedReader = await bootNode("elect-tamper");
  await copyLedgerPrefix(chair, tamperedReader, ["parliament"]);
  await tamperedReader.db.writeJSON([...roster.path, "c", "0"], { v: "eus.roster.chunk/1", i: 0, pubs: [outsider.id.pubHex] });
  const badView = await tamperedReader.call("round.get", { path: rd.path });
  ok(badView.of === 0, "tampered roster chunk fails Merkle verification (of=0)");

  // Old round (without roster, using pubs) still works identically!
  const oldRd = await chair.call("round.open", { at: ["oldrealm"], title: "Legacy Table", who: { pubs: [chair.id.pubHex] }, rule: { pass: "half" } });
  const oldGet = await chair.call("round.get", { path: oldRd.path });
  ok(oldGet && oldGet.of === 1 && !oldGet.roster, "legacy rounds without roster stay 100% readable");
}

async function testItem4RealmProgramRegister() {
  const k = await bootNode("prog-reg");
  // Realm /city registers /hub/ad33 (speak + layer) and an expired /hub/oldapp
  await k.call("layer.acceptProgram", { at: ["city"], program: ["hub", "ad33"], can: ["speak", "layer"], until: Date.now() + 86400000 });
  await k.call("layer.acceptProgram", { at: ["city"], program: ["hub", "oldapp"], can: ["speak"], until: Date.now() - 1000 });

  // Sub-realm /city/hall inherits /city's register!
  const reg = await k.call("layer.programs", { at: ["city", "hall"] });
  ok(reg.hasRegister && reg.at.join("/") === "city" && reg.items.length === 2, "realm program register inherited by sub-realms");

  // Open tables via accepted program, unaccepted program, and expired program!
  const tGood = await k.call("round.open", { at: ["city", "hall"], title: "Accepted Table", who: { pubs: [k.id.pubHex] }, rule: { pass: "half" }, _by: ["hub", "ad33"] });
  const tRogue = await k.call("round.open", { at: ["city", "hall"], title: "Rogue Table", who: { pubs: [k.id.pubHex] }, rule: { pass: "half" }, _by: ["hub", "rogue"] });
  const tExp = await k.call("round.open", { at: ["city", "hall"], title: "Expired Table", who: { pubs: [k.id.pubHex] }, rule: { pass: "half" }, _by: ["hub", "oldapp"] });
  // Realm without a register: any table is fine
  const tFree = await k.call("round.open", { at: ["openplace"], title: "Free Table", who: { pubs: [k.id.pubHex] }, rule: { pass: "half" }, _by: ["hub", "rogue"] });

  const list = await k.call("round.list", { at: ["city"] });
  const rGood = list.find((x) => x.path.join("/") === tGood.path.join("/"));
  const rRogue = list.find((x) => x.path.join("/") === tRogue.path.join("/"));
  const rExp = list.find((x) => x.path.join("/") === tExp.path.join("/"));
  const gRogue = await k.call("round.get", { path: tRogue.path });
  const gFree = await k.call("round.get", { path: tFree.path });

  ok(list.length === 3, "unaccepted tables are NOT hidden from round.list");
  ok(rGood && !rGood.unaccepted, "accepted program table is not marked unaccepted");
  ok(rRogue && rRogue.unaccepted === true && rRogue.program.join("/") === "hub/rogue" && gRogue.unaccepted === true,
    "unaccepted program table flagged unaccepted:true in both list & get");
  ok(rExp && rExp.unaccepted === true && rExp.programReason === "expired", "expired program table flagged unaccepted with reason 'expired'");
  ok(gFree && !gFree.unaccepted, "realm without a program register does not flag unaccepted");

  // Revoke /hub/ad33 -> immediately flagged unaccepted
  await k.call("layer.revokeProgram", { at: ["city"], program: ["hub", "ad33"] });
  const gAfterRevoke = await k.call("round.get", { path: tGood.path });
  ok(gAfterRevoke.unaccepted === true, "revoking program from register marks its tables unaccepted");
}

async function testItem5SocialCommandsAndDocs() {
  const k = await bootNode("soc-me");
  const bob = { tid: "bob@x", pub: pubOf(88) };
  const carol = { tid: "carol@x", pub: pubOf(89) };
  await k.call("people.set", [bob.tid, bob.pub, ["friend"]]);
  await k.call("people.set", [carol.tid, carol.pub, ["friend"]]);

  // 5a. Unified profile doc (name, about, avatar, work, place, langs, link)
  const prof = await k.call("social.setProfile", {
    name: "Fong", about: "Building EUS", avatar: "data:image/png;base64,AA==",
    work: "HistoryMap", place: "Hong Kong", langs: "en, zh-TW", link: "https://eus.example",
  });
  const profRead = await k.call("social.profile", {});
  const onTree = await k.db.resolveJSON(["profile", k.id.traceid, k.id.pubHex, "social.json"]);
  ok(prof.name === "Fong" && profRead.work === "HistoryMap" && profRead.place === "Hong Kong"
    && profRead.langs === "en, zh-TW" && profRead.link === "https://eus.example" && onTree.about === "Building EUS",
    "social.setProfile & social.profile read/write unified profile/<tid>/<pub>/social doc");

  // 5b. Send DM message
  const dm = await k.call("social.send", { to: bob.pub, text: "Hello Bob!" });
  const dmFeed = await k.feed(await k.trust.chatRoot(bob.pub, bob.tid));
  ok(dm.ok && dm.path[3] === (LT.TO_SEG || "to") && dmFeed.some((m) => m.text.includes("Hello Bob!")), "social.send writes DM to WorldTalk/ConSense thread");

  // 5c. Mute, Pin, Block & Unblock
  await k.call("social.mute", { pub: bob.pub, on: true });
  await k.call("social.pin", { pub: bob.pub, on: true });
  await k.call("social.block", { pub: carol.pub, on: true });
  const wtState1 = await k.db.resolveJSON(k.appStatePath("worldtalk"));
  ok(wtState1.muted[bob.pub] === 1 && !!wtState1.pinned[bob.pub] && !!wtState1.blocked[carol.pub],
    "social.mute/pin/block persist in unified worldtalk state doc");
  await k.call("social.block", { pub: carol.pub, on: false });
  const wtState2 = await k.db.resolveJSON(k.appStatePath("worldtalk"));
  ok(!wtState2.blocked[carol.pub], "social.block({on:false}) unblocks cleanly");

  // 5d. Create, Send to, Edit, List, and Leave Group
  const grp = await k.call("social.groupCreate", { name: "Builders", members: [bob.pub] });
  ok(!!grp.gid && grp.members.length === 2, "social.groupCreate creates group & invites members");
  const gMsg = await k.call("social.send", { gid: grp.gid, text: "Welcome team" });
  const gFeed = await k.feed(["profile", k.id.traceid, k.id.pubHex, "groups", grp.gid]);
  ok(gMsg.ok && gFeed.some((m) => m.text.includes("Welcome team")), "social.send({gid}) posts to group thread");
  const edited = await k.call("social.groupEdit", { gid: grp.gid, name: "Core Builders", add: [carol.pub], remove: [bob.pub] });
  ok(edited.name === "Core Builders" && edited.members.some((m) => m.pub === carol.pub) && !edited.members.some((m) => m.pub === bob.pub),
    "social.groupEdit renames, adds carol, removes bob");
  const glist = await k.call("social.groups", {});
  ok(glist.length === 1 && glist[0].name === "Core Builders", "social.groups lists active groups");
  await k.call("social.groupLeave", { gid: grp.gid });
  ok((await k.call("social.groups", {})).length === 0, "social.groupLeave removes group cleanly");

  // 5e. OS catalog docs & Gate enforcement (ops & mi ready)
  const cat = k.catalog();
  for (const key of [
    "relation.stance", "relation.set", "relation.redo", "relation.history", "relation.export", "relation.import",
    "round.roster", "round.proof", "round.verifyProof",
    "layer.programs", "layer.acceptProgram", "layer.revokeProgram", "layer.checkProgram",
    "social.profile", "social.setProfile", "social.send", "social.mute", "social.pin", "social.block",
    "social.groups", "social.groupCreate", "social.groupEdit", "social.groupLeave",
  ]) {
    const cmd = cat.cmds.find((c) => c.key === key);
    ok(!!cmd && cmd.hasDocs && !!cmd.hint, `catalog doc registered for ${key}`);
  }

  // Gate enforces ties permission on social.block & relation.set for non-builtin third-party app!
  const app = { path: ["hub", "third"], name: "third", key: "hub/third" };
  await LT.Gate.setPolicy(k, app.path, { ties: "deny" });
  let blockedTies = false;
  try { await LT.Gate.exec(k, app, "call", ["social.block", { pub: bob.pub, on: true }]); }
  catch (e) { blockedTies = e && e.name === "PermissionDenied" && e.kind === "ties"; }
  ok(blockedTies, "Gate enforces 'ties' permission on social.block for third-party apps/agents");
}

async function main() {
  await testItem1And2CirclesAndStance();
  await testItem1Scale100k2k();
  await testItem3VerifiableElectorate();
  await testItem4RealmProgramRegister();
  await testItem5SocialCommandsAndDocs();
  console.log(`\npeople-circles: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
