// node test/about.mjs — tests for node .talk, round .talk, core/about.js, and .settle version road.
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/pact.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/layer.js", "core/relation.js", "core/sense.js", "core/about.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return String((e && e.message) || e); } };
const pubOf = (i) => (Math.imul(i + 1, 2654435761) >>> 0).toString(16).padStart(8, "0").repeat(8);
const samples = {};

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  k._matterConfirmDoes = async () => true;
  return k;
}

async function linkFriends(a, b) {
  await a.trust.linkPeer(b.id.traceid, b.id.pubHex, ["friend"]);
  await b.trust.linkPeer(a.id.traceid, a.id.pubHex, ["friend"]);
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
    await to.ledger.merge(item.c, { noRateLimit: true });
  }
}

async function testTalkAndRound(alice, bob, carol) {
  const appPath = ["hub", "game", "chess"];
  await alice.db.write(appPath, LT.U.utf8("/* chess v1 */"), { kind: "app", name: "Chess", version: "1.0.0" });
  await alice.db.write([...appPath, ".icon"], LT.U.utf8("<svg/>"), { mime: "image/svg+xml" });
  for (const n of [bob, carol]) await carryJson(alice, n, appPath);

  // 1. Talk at a hub node between 3 kernels by JSON carry + media, poll, reply, heart, echo, trail, thread, audience
  const sqPost = await alice.call("topic.post", { subject: "Square Coffee", text: "Hello square" });
  const pMedia = await alice.call("topic.post", {
    about: appPath,
    text: "Opening notes",
    media: [{ mime: "image/png", bytes: new Uint8Array([137, 80, 78, 71, 1, 2]), name: "board.png" }],
  });
  ok(pMedia.path.slice(0, 4).join("/") === "hub/game/chess/.talk" && pMedia.depth === 1, "post under <node>/.talk");
  const poll = await alice.call("topic.post", {
    kind: "poll", about: appPath, text: "Time control?", poll: { options: ["Blitz", "Rapid", "Daily"] },
  });
  const echoToNode = await alice.call("topic.post", {
    kind: "echo", about: appPath, text: "from square", echo: { path: sqPost.path },
  });
  ok(echoToNode.echo && echoToNode.echo.text === "Hello square", "echo brings square post to node");

  await carryJson(alice, bob, appPath);
  await carryJson(alice, carol, appPath);

  const reply = await bob.call("topic.post", { parent: pMedia.path, text: "Nice board!" });
  const deep = await bob.call("topic.post", { parent: reply.path, text: "Agree" });
  await bob.call("topic.heart", { path: pMedia.path, on: true });
  await bob.call("topic.touch", { path: poll.path, vote: 1 });
  const echoToSq = await bob.call("topic.post", {
    kind: "echo", subject: "Square Coffee", text: "from node", echo: { path: pMedia.path },
  });
  ok(echoToSq.echo && echoToSq.echo.text === "Opening notes", "echo brings node post back to square");

  await carryJson(bob, carol, appPath);
  await carryJson(bob, alice, appPath);
  await carol.call("topic.heart", { path: pMedia.path, on: true });
  await carol.call("topic.touch", { path: poll.path, vote: 1, emoji: "🔥" });
  await carryJson(carol, alice, appPath);

  const listed = await alice.call("topic.list", { path: [...appPath, ".talk"], sort: "new" });
  ok(listed.items.length === 3 && listed.total === 3, "3 top-level posts listed at <node>/.talk");
  const gotMedia = await alice.call("topic.get", { path: pMedia.path });
  const bytes = await alice.call("topic.media", { path: pMedia.path, i: 0 });
  ok(gotMedia.hearts === 2 && gotMedia.replies === 1 && bytes && bytes.length === 6, "hearts, reply count, media bytes on node talk");
  const gotPoll = await alice.call("topic.get", { path: poll.path });
  ok(gotPoll.touch.votes[1] === 2 && gotPoll.touch.emoji["🔥"] === 1, "poll votes and emoji touch on node talk");
  const tr = await alice.call("topic.trail", { path: deep.path });
  ok(tr.depth === 3 && tr.posts.length === 2 && tr.about.join("/") === "hub/game/chess", "trail works on node talk");
  const thr = await alice.call("topic.thread", { path: [...appPath, ".talk"], depth: 3 });
  ok(thr.some((c) => c.path.join("/") === pMedia.path.join("/") && c.children.length === 1 && c.children[0].children.length === 1), "thread works on node talk");

  // Audience inheritance + setAudience({about})
  const aud0 = await alice.call("topic.audience", { about: appPath });
  ok(aud0.public === false, ".talk inherits node law (not public by default)");
  const aud1 = await alice.call("topic.setAudience", { about: appPath, public: true });
  const tagsWhilePub = await alice.trust.pathTagsFor([...appPath, ".talk"]);
  ok(aud1.public === true && tagsWhilePub.tags.some((t) => t.tag === "friend") && tagsWhilePub.tags.some((t) => t.tag === "everyone"), "setAudience({about, public:true}) keeps inherited friend law + adds everyone");
  const aud2 = await alice.call("topic.setAudience", { about: appPath, public: false });
  ok(aud2.public === false, "setAudience({about, public:false}) restores non-public");

  // 2. Square unchanged
  const sqSubjs = await alice.call("topic.list", { path: ["topic"] });
  const sqScan = await alice.call("topic.scan", { limit: 20 });
  const sqSearch = await alice.call("topic.search", { q: "Opening" });
  const sqPerson = await alice.call("topic.person", { pub: alice.id.pubHex });
  ok(sqSubjs.items.every((s) => s.path[0] === "topic") && sqScan.items.every((c) => c.path[0] === "topic"), "square subjects & scan unaffected by node .talk");
  ok(sqSearch.posts.length === 0 && sqPerson.posts === 1, "square search & person stay scoped to /topic");

  // 3. Private paths refuse talk, rate, report
  for (const priv of [["contact", "a"], ["key", "k1"], ["activity", "me"]]) {
    ok((await throws(() => alice.call("topic.post", { about: priv, text: "no" }))).includes("private"), `topic.post refuses /${priv[0]}`);
    ok((await throws(() => alice.call("topic.list", { path: [...priv, ".talk"] }))).includes("private"), `topic.list refuses /${priv[0]}`);
    ok((await throws(() => alice.call("about.rate", { path: priv, v: 5 }))).includes("private"), `about.rate refuses /${priv[0]}`);
    ok((await throws(() => alice.call("about.report", { path: priv, why: "spam" }))).includes("private"), `about.report refuses /${priv[0]}`);
  }

  // 4. Node install without talk (node.js skips dot children + closure/pkg.progress exclude .talk)
  const names = await LT.Node.hubNames(alice, appPath);
  ok(!names.includes(".talk"), "node.hubNames skips .talk");
  const prog = await alice.call("pkg.progress", { path: appPath });
  ok(prog.files === 2 && prog.items.every((it) => !it.path.includes(".talk")), "pkg.progress closure never installs .talk");
  const progTree = await alice.call("pkg.progress", { path: appPath, tree: true });
  ok(progTree.items.every((it) => !it.path.includes(".talk")), "pkg.progress tree:true never installs .talk");

  // 5. Round discussion lives at <round.at>/.talk and legacy /topic/round-... still readable
  const rm = await alice.call("matter.raise", [{ kind: "chess.rule", text: "Enable 3-fold draw?", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }, { at: appPath }]);
  const rnd = await alice.call("round.open", { at: appPath, title: "Chess rules", agenda: [rm.path], who: { pubs: [alice.id.pubHex, bob.id.pubHex] } });
  ok(rnd.talk && rnd.talk.slice(0, 4).join("/") === "hub/game/chess/.talk", "round.open creates one thread at <round.at>/.talk");
  const said1 = await alice.call("round.say", { path: rnd.path, text: "Auto-draw helps blitz" });
  ok(said1.path.slice(0, 5).join("/") === rnd.talk.join("/"), "round.say replies inside the round thread at <round.at>/.talk");
  // Simulate legacy /topic/round-... post on the same round -> still readable!
  const legacySubj = LT.Round.topicSubjectFor(rnd.path);
  await alice.call("topic.post", { subject: legacySubj, text: "Legacy round note" });
  const rGot = await alice.call("round.get", { path: rnd.path });
  ok(rGot.said.some((x) => x.text === "Auto-draw helps blitz") && rGot.said.some((x) => x.text === "Legacy round note"), "round.get reads both <at>/.talk and legacy /topic/round-...");
}

async function testRatesAndReports(alice, bob, carol) {
  const appPath = ["hub", "game", "chess"];
  // 6. Ratings + 5,000 made-up raters move avg, not trust.avg
  const rA = await alice.call("about.rate", { path: appPath, v: 5 });
  await bob.call("about.rate", { path: appPath, v: 5 });
  await carryJson(alice, carol, appPath);
  await carryJson(bob, carol, appPath);
  // Inject 5,000 made-up raters (1 star each) on carol's device
  const sybilHash = await carol.blobs.putJSON({ v: 1, ts: Date.now() });
  const rateBase = [...appPath, ".rate"].join("\n");
  for (let i = 0; i < 5000; i++) {
    const fp = pubOf(90000 + i);
    await carol.ledger.tree.set(rateBase + "\n" + fp + "\n\u0001" + fp, { hash: sybilHash, meta: "", ts: Date.now(), sig: "00".repeat(64) });
  }
  LT.About._state(carol).rateCache.clear();
  LT.About._state(carol).summaryCache.clear();
  const cGet = await carol.call("about.get", { path: appPath });
  samples.get = cGet;
  samples.rate = rA;
  ok(cGet.rate.n === 5002 && cGet.rate.avg < 1.05, `5,000 made-up raters pull unweighted avg down (avg=${cGet.rate.avg}, n=${cGet.rate.n})`);
  ok(cGet.rate.trust.n === 2 && Math.abs(cGet.rate.trust.avg - 5) < 1e-6 && cGet.rate.trust.share > 0.6, `trust.avg stays 5.0 despite 5,000 made-up raters (got ${JSON.stringify(cGet.rate.trust)})`);
  ok(cGet.talk.n >= 3 && cGet.rounds.length === 1 && cGet.versions && cGet.versions.n >= 1, "about.get includes talk, open rounds, and hub versions");

  // Null removes my rating
  await alice.call("about.rate", { path: appPath, v: null });
  const aAfterRm = await alice.call("about.get", { path: appPath });
  ok(aAfterRm.rate.mine === null, "about.rate({v:null}) removes own rating");

  // 7. Reports: one per person, grouped into one pile, hide/stop affect only me, trust share & heads
  const rep1 = await alice.call("about.report", { path: appPath, why: "broken-build", text: "crashes on start" });
  const rep1b = await alice.call("about.report", { path: appPath, why: "broken-build", text: "still crashes" });
  ok(rep1.id === rep1b.id && rep1.path.join("/") === rep1b.path.join("/"), "one report matter per person and node");
  const rep2 = await bob.call("about.report", { path: appPath, why: "broken-build", text: "confirmed crash" });
  samples.report = rep1;
  await carryJson(alice, carol, appPath);
  await carryJson(bob, carol, appPath);
  // Wait for matter ingest on carol
  const msC = LT.Matter._state(carol);
  if (msC && msC.inFlight) await Promise.all([...msC.inFlight]);
  const mvC = await carol.call("matter.view", { at: appPath, kind: "about.report" });
  ok(mvC.piles.length === 1 && mvC.piles[0].n === 2, `reports about one node grouped into 1 pile (piles=${mvC.piles.length}, n=${mvC.piles[0] && mvC.piles[0].n})`);
  const cBeforeAns = await carol.call("about.get", { path: appPath });
  ok(cBeforeAns.reports.heads === 2 && cBeforeAns.reports.open === 2 && cBeforeAns.reports.trust.n === 2 && cBeforeAns.reports.trust.share > 0.6, "reports show trust share and head count");

  // Carol answers 'hide' -> hidden only for Carol; Bob answers 'stop' -> cut only for Bob!
  await carol.call("matter.answer", { paths: [rep1.path, rep2.path], act: "hide" });
  const cHid = await carol.call("about.get", { path: appPath });
  const aStill = await alice.call("about.get", { path: appPath });
  ok(cHid.reports.hidden === true && cHid.reports.mine === "hide" && cHid.reports.open === 0, "hide sets hidden for Carol");
  ok(aStill.reports.hidden === false && aStill.reports.stopped === false, "Carol's hide does not affect Alice");

  await carryJson(alice, bob, appPath);
  await bob.call("matter.answer", { paths: [rep1.path], act: "stop" });
  const bStop = await bob.call("about.get", { path: appPath });
  const bLaw = await bob.trust.pathTagsFor(appPath);
  const cLaw = await carol.trust.pathTagsFor(appPath);
  ok(bStop.reports.stopped === true && bLaw && bLaw.cut === true, "stop cuts path law on Bob's device so Bob does not pass it on");
  ok(cLaw && cLaw.cut === false && !(await carol.call("about.get", { path: appPath })).reports.stopped, "Bob's stop does not affect Carol");

  // Bob answers 'fine' -> clears stop & restores inherited path law
  await bob.call("matter.answer", { paths: [rep1.path], act: "fine" });
  const bFine = await bob.call("about.get", { path: appPath });
  const bLaw2 = await bob.trust.pathTagsFor(appPath);
  ok(bFine.reports.stopped === false && bLaw2 && bLaw2.cut === false, "fine clears local stop and restores path law");
}

async function testSettleAndHostile(alice, bob, carol) {
  // 8a. No .settle = old behaviour
  const plainPath = ["hub", "tool", "plain"];
  await alice.db.write(plainPath, LT.U.utf8("/* plain v1 */"), { kind: "app", name: "Plain", version: "1.0" });
  const plainV = await alice.call("pkg.versions", { path: plainPath });
  ok(plainV.main && plainV.main.version === "1.0" && plainV.versions[0].settled === undefined && !plainV.settle, "without .settle, pkg.versions keeps old behaviour");

  // 8b. With .settle (co-signed by alice & bob so carol's consensus accepts it): publisher alone cannot settle; propose -> back -> settled -> main
  const govPath = ["hub", "tool", "governed"];
  const settleDoc = { v: "eus.settle/1", rule: { pass: "half" }, min: 2, days: 0 };
  await alice.db.writeJSON([...govPath, ".settle"], settleDoc);
  await bob.db.writeJSON([...govPath, ".settle"], settleDoc);
  await carryJson(bob, carol, [...govPath, ".settle"]);
  const pub1 = await alice.call("pkg.publish", {
    path: govPath, source: "/* v1 */", name: "Governed", version: "1.0.0", notes: "Initial proposal", propose: true,
  });
  samples.propose = pub1.proposal;
  ok(pub1.proposal && pub1.proposal.talk && pub1.proposal.matter, "pkg.publish({propose:true}) opens talk thread + about.version matter");
  const stSolo = await alice.call("about.standing", { path: govPath });
  const pvSolo = await alice.call("pkg.versions", { path: govPath });
  ok(stSolo.versions[0].settled === false && pvSolo.main === null && pvSolo.versions[0].settled === false, "publisher alone cannot settle and is not marked main");

  // Carry to bob & carol; bob backs via matter.answer('back' -> does db.endorse)
  await carryJson(alice, bob, govPath);
  await carryJson(alice, carol, govPath);
  await bob.call("matter.answer", { paths: [pub1.proposal.matter], act: "back" });
  await carryJson(bob, alice, govPath);
  await carryJson(bob, carol, govPath);

  const stSettled = await carol.call("about.standing", { path: govPath });
  const pvSettled = await carol.call("pkg.versions", { path: govPath });
  samples.standing = stSettled;
  ok(stSettled.versions[0].settled === true && stSettled.versions[0].heads === 2 && stSettled.versions[0].share === 1, "after bob backs, standing shows settled:true");
  ok(pvSettled.main && pvSettled.main.hash === pub1.hash && pvSettled.versions[0].settled === true, "settled version becomes main in pkg.versions");

  // Carol also backs v1 so bob+carol keep v1 settled when alice proposes v2
  await carol.call("matter.answer", { paths: [pub1.proposal.matter], act: "back" });
  // Propose v2: publisher alone stays unsettled while v1 stays main!
  const pub2 = await alice.call("pkg.publish", {
    path: govPath, source: "/* v2 */", name: "Governed", version: "2.0.0", notes: "v2 proposal", propose: true,
  });
  await carryJson(alice, carol, govPath);
  const pv2 = await carol.call("pkg.versions", { path: govPath });
  ok(pv2.main && pv2.main.hash === pub1.hash && pv2.rising.some((r) => r.hash === pub2.hash && r.settled === false), "unsettled v2 stays in rising while settled v1 stays main");

  // 8c. .settle with days + two-thirds + custom {share}
  const dayPath = ["hub", "tool", "timed"];
  const timedSettle = { v: "eus.settle/1", rule: { pass: "two-thirds" }, min: 2, days: 3 };
  await alice.db.writeJSON([...dayPath, ".settle"], timedSettle);
  await bob.db.writeJSON([...dayPath, ".settle"], timedSettle);
  const tPub = await alice.db.write(dayPath, LT.U.utf8("/* timed */"), { kind: "app", name: "Timed", version: "1.0" });
  await bob.db.endorse(dayPath, tPub.hash, tPub.meta);
  await carryJson(alice, carol, dayPath);
  await carryJson(bob, carol, dayPath);
  const stEarly = await carol.call("about.standing", { path: dayPath, now: Date.now() + 1 * 86400000 });
  const stReady = await carol.call("about.standing", { path: dayPath, now: Date.now() + 4 * 86400000 });
  ok(stEarly.versions[0].settled === false && stEarly.versions[0].days < 3, ".settle days gate blocks early settling");
  ok(stReady.versions[0].settled === true && stReady.versions[0].days >= 3, ".settle days gate settles once days reached");
  ok(LT.About.normSettle({ v: "eus.settle/1", rule: { pass: { share: 0.75 } }, min: 2, days: 1 }).rule.pass.share === 0.75, "normSettle accepts {share} rule");

  // 8d. /hub/sys is never touched by propose or publish
  ok((await throws(() => alice.call("about.propose", { path: ["hub", "sys", "kernel.js"], hash: pub1.hash, text: "nope" }))).includes("system code"), "about.propose refuses /hub/sys");
  ok((await throws(() => alice.call("pkg.publish", { path: ["hub", "sys", "x.js"], source: "/*x*/", name: "x", version: "1", propose: true }))).includes("system code"), "pkg.publish refuses /hub/sys");

  // 9. Hostile bodies: __proto__, huge, wrong signer at .rate/<other>
  const hostilePath = ["hub", "tool", "hostile"];
  await alice.db.write(hostilePath, LT.U.utf8("/* h */"), { kind: "app", name: "Hostile", version: "1" });
  await alice.call("about.rate", { path: hostilePath, v: 4 });
  // Wrong signer: bob signs at .rate/<carol>
  await bob.db.writeJSON([...hostilePath, ".rate", carol.id.pubHex], { v: 1, ts: Date.now() });
  // __proto__ + huge body at bob's own .rate/<bob>
  await bob.db.write([...hostilePath, ".rate", bob.id.pubHex], LT.U.utf8('{"__proto__":{"polluted":true},"v":99,"pad":"' + "x".repeat(200000) + '"}'));
  // Hostile .settle body
  await bob.db.write([...hostilePath, ".settle"], LT.U.utf8('{"__proto__":{"polluted":true},"v":"eus.settle/1","rule":{"pass":{"share":999}}}'));
  await carryJson(bob, alice, hostilePath);
  const hGet = await alice.call("about.get", { path: hostilePath });
  const hSt = await alice.call("about.standing", { path: hostilePath });
  ok(({}).polluted === undefined, "no prototype pollution from hostile bodies");
  ok(hGet.rate.n === 1 && hGet.rate.avg === 4, "wrong signer at .rate/<other> and invalid huge rating ignored");
  ok(hSt.settle === null, "invalid hostile .settle ignored safely");
  ok((await throws(() => alice.call("about.rate", { path: ["hub", "__proto__", "x"], v: 3 }))).includes("invalid path"), "__proto__ path segment rejected");
}

async function testScale() {
  const k = await bootNode("ab-scale");
  // 100,000 posts spread across 1,000 nodes (100 posts per node) + 1 square subject
  const N_NODES = 1000, PER_NODE = 100;
  const bodyHash = await k.blobs.putJSON({ v: 3, kind: "note", from: "u@x", ts: Date.now(), text: "Scale node post" });
  const pub = k.id.pubHex;
  const pre = pub.slice(0, 12);
  const pairs = [];
  const tLoad0 = performance.now();
  const baseTs = 1790000000000;
  for (let n = 0; n < N_NODES; n++) {
    const prefix = `hub\ncat\nn${n}\n.talk\n`;
    for (let j = 0; j < PER_NODE; j++) {
      const id = String(baseTs + n * 1000 + j).padStart(14, "0") + "-" + pre + "-" + String(j).padStart(4, "0");
      pairs.push([prefix + id + "\n\u0001" + pub, { hash: bodyHash, meta: "", ts: baseTs + j, sig: "00".repeat(64) }]);
    }
  }
  await k.ledger.tree.setMany(pairs);
  const loadMs = performance.now() - tLoad0;

  // Cold & warm list of ONE node's talk (must follow size of that node's 100 posts, NOT 100k!)
  const oneNode = ["hub", "cat", "n42", ".talk"];
  const tCold0 = performance.now();
  const lCold = await k.call("topic.list", { path: oneNode, sort: "new", limit: 30 });
  const listColdMs = performance.now() - tCold0;
  const tWarm0 = performance.now();
  const lWarm = await k.call("topic.list", { path: oneNode, sort: "new", limit: 30 });
  const listWarmMs = performance.now() - tWarm0;
  ok(lCold.total === PER_NODE && lCold.items.length === 30 && lWarm.items.length === 30, "100k/1k-node: single node list returns exact 100 total, 30 page");
  ok(listColdMs < 200 && listWarmMs < 50, `single node talk list fast (cold=${listColdMs.toFixed(1)}ms, warm=${listWarmMs.toFixed(1)}ms)`);

  // Cheap watch overhead check: 2,000 unrelated claims under /store must cost almost nothing
  const tWatch0 = performance.now();
  for (let i = 0; i < 2000; i++) {
    k.ledger.onChange(`store\nu\np\nfile${i}`, pub, { hash: bodyHash, meta: "", ts: baseTs + i, sig: "" });
  }
  const watch2kMs = performance.now() - tWatch0;
  ok(watch2kMs < 100, `2,000 unrelated claims through prefix-free watchers fast (${watch2kMs.toFixed(1)}ms)`);

  // about.many on 100 paths < 50 ms warm
  const paths100 = Array.from({ length: 100 }, (_, i) => ["hub", "cat", "n" + i]);
  const tManyCold0 = performance.now();
  const mCold = await k.call("about.many", { paths: paths100 });
  const manyColdMs = performance.now() - tManyCold0;
  const tManyWarm0 = performance.now();
  const mWarm = await k.call("about.many", { paths: paths100 });
  const manyWarmMs = performance.now() - tManyWarm0;
  samples.many = mWarm[0];
  ok(mCold.length === 100 && mWarm.length === 100 && mWarm[0].talk.n === PER_NODE, "about.many returns 100 short summaries with talk counts");
  ok(manyWarmMs < 50, `about.many(100 paths) warm < 50 ms (got ${manyWarmMs.toFixed(2)}ms)`);

  console.log("# TIMINGS:", JSON.stringify({
    posts: N_NODES * PER_NODE, nodes: N_NODES,
    loadMs: +loadMs.toFixed(1),
    nodeListColdMs: +listColdMs.toFixed(2),
    nodeListWarmMs: +listWarmMs.toFixed(2),
    watch2kUnrelatedMs: +watch2kMs.toFixed(2),
    aboutMany100ColdMs: +manyColdMs.toFixed(2),
    aboutMany100WarmMs: +manyWarmMs.toFixed(2),
  }));
}

async function main() {
  const alice = await bootNode("ab-alice");
  const bob = await bootNode("ab-bob");
  const carol = await bootNode("ab-carol");
  await linkFriends(alice, bob);
  await linkFriends(alice, carol);
  await linkFriends(bob, carol);
  await testTalkAndRound(alice, bob, carol);
  await testRatesAndReports(alice, bob, carol);
  await testSettleAndHostile(alice, bob, carol);
  await testScale();
  console.log("# SAMPLES:", JSON.stringify(samples));
  console.log(`about: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
