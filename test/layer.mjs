// node test/layer.mjs — core/layer.js + matter/round ref integration tests:
// 200 random trees/declarations vs brute-force oracle, 5-deep nested games, 300 random ref-pile
// answer isolation cases, personal division, endorsement winner, stranger claimed, hostile decls,
// fact budget, round lens, and 1M/20k + 100k sliced/warm benchmarks.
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/pact.js", "core/bond.js", "core/matter.js", "core/round.js", "core/layer.js", "core/relation.js", "core/sense.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const pubOf = (i) => (Math.imul(i + 1, 2654435761) >>> 0).toString(16).padStart(8, "0").repeat(8);
const nowPerf = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

function makeRng(seed) {
  let r = seed >>> 0;
  return () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
}

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  if (!k._svc || !k._svc.has("layer")) throw new Error("layer service not mounted");
  return k;
}

function oracleVal(item, objPath, by, tagMap) {
  if (by.seg !== undefined) {
    if (objPath.length <= item.at.length && objPath.every((s, i) => item.at[i] === s)) {
      return item.at.length > objPath.length + by.seg ? item.at[objPath.length + by.seg] : null;
    }
    return null;
  }
  if (by.kind) return item.kind;
  if (by.from) return item.fromPub;
  if (by.time) return LT.Layer._timeBucket(item.ts, by.time);
  if (by.tag) return tagMap.get(item.fromPub) || null;
  if (by.fact !== undefined) return LT.Layer._extractFact(item.body, by.fact, by.steps);
  return null;
}

async function testRandomOracle200() {
  const rng = makeRng(20261229);
  const k = await bootNode("layer-oracle");
  const ix = LT.Matter._state(k).ix;
  const KINDS = ["game.move", "game.rule", "door.open", "city.road"];
  const SIDES = ["ash", "river", "harbour", "exile"];
  const SEGS0 = ["north", "south", "east", "west"];
  const SEGS1 = ["a", "b", "c"];
  const PUBS = [pubOf(1), pubOf(2), pubOf(3), pubOf(4)];
  const tagMap = new Map([[PUBS[0], ["friend"]], [PUBS[1], ["party"]], [PUBS[2], ["friend", "party"]]]);
  // Register contacts with tags in kernel trust
  for (const [pub, tags] of tagMap.entries()) {
    const tid = "p" + pub.slice(0, 6) + "@x";
    for (const tg of tags) await k.call("people.link", [tid, pub, tg]);
  }
  const baseTs = Date.UTC(2026, 5, 1, 12, 0, 0);
  let mismatches = 0;

  for (let t = 0; t < 200; t++) {
    const rootSeg = "o" + t;
    const objPath = [rootSeg];
    const items = [];
    const nItems = 5 + Math.floor(rng() * 18);
    for (let i = 0; i < nItems; i++) {
      const s0 = rng() < 0.15 ? null : SEGS0[Math.floor(rng() * SEGS0.length)];
      const s1 = s0 && rng() < 0.7 ? SEGS1[Math.floor(rng() * SEGS1.length)] : null;
      const at = s0 ? (s1 ? [rootSeg, s0, s1] : [rootSeg, s0]) : [rootSeg];
      const kind = KINDS[Math.floor(rng() * KINDS.length)];
      const fromPub = PUBS[Math.floor(rng() * PUBS.length)];
      const ts = baseTs + Math.floor(rng() * 45) * 86400000;
      const due = rng() < 0.25 ? Date.now() - 10000 : 0;
      const weight = Math.floor(rng() * 4);
      const side = rng() < 0.85 ? SIDES[Math.floor(rng() * SIDES.length)] : "";
      const score = Math.floor(rng() * 120);
      const body = {
        v: "eus.matter/1", kind, text: "item " + i,
        facts: [...(side ? [{ k: "side", v: side, t: "text" }] : []), { k: "score", v: score, t: "num" }],
        acts: [{ id: "ok", label: "OK" }], weight, due,
      };
      const id = `m${t}-${i}`;
      ix.add({ at, id, kind, actSig: "ok", group: "", fromPub, ts, due, weight, state: 0, body });
      items.push({ at, kind, fromPub, ts, late: due > 0 ? 1 : 0, weight, body });
    }
    const decl = {
      v: "eus.layer/1",
      label: "Obj " + t,
      facets: [
        { id: "path", label: "Path", levels: [{ by: { seg: 0 } }, { by: { seg: 1 } }] },
        { id: "loc", label: "Loc", levels: [{ by: { seg: 0 } }, { by: { seg: 1 } }] },
        { id: "kind", label: "Kind", levels: [{ by: { kind: true } }] },
        { id: "side", label: "Side", levels: [{ by: { fact: "side" } }] },
        { id: "score", label: "Score", levels: [{ by: { fact: "score", steps: [30, 80] } }] },
        { id: "day", label: "Month", levels: [{ by: { time: "month" } }] },
        { id: "who", label: "Who", levels: [{ by: { from: true } }] },
        { id: "tag", label: "Tag", levels: [{ by: { tag: true } }] },
      ],
    };
    await k.call("layer.set", { path: objPath, body: decl });

    // Pick a random facet & test level 0 (and level 1 for loc) vs brute-force oracle
    const f = decl.facets[Math.floor(rng() * decl.facets.length)];
    const res = await k.call("layer.tree", { ref: "/" + rootSeg, facet: f.id, limit: 200 });
    const oMap = new Map();
    let oLoose = 0, oLate = 0;
    for (const it of items) {
      oLate += it.late;
      const v = oracleVal(it, objPath, f.levels[0].by, tagMap);
      if (v == null || (Array.isArray(v) && !v.length)) { oLoose++; continue; }
      const vals = Array.isArray(v) ? v : [v];
      for (const x of vals) {
        const cur = oMap.get(x) || { n: 0, late: 0, weight: 0 };
        cur.n++; cur.late += it.late; if (it.weight > cur.weight) cur.weight = it.weight;
        oMap.set(x, cur);
      }
    }
    if (res.total !== items.length || res.late !== oLate || res.loose !== oLoose || res.kids.length !== oMap.size) {
      mismatches++;
      if (mismatches <= 3) console.error("oracle mismatch", t, f.id, { got: { total: res.total, late: res.late, loose: res.loose, k: res.kids.length }, exp: { total: items.length, late: oLate, loose: oLoose, k: oMap.size } });
    } else {
      for (const kd of res.kids) {
        const parsed = LT.Layer.parse(kd.ref);
        const val = parsed.choices.length ? parsed.choices[parsed.choices.length - 1].value : parsed.path[parsed.path.length - 1];
        const exp = oMap.get(val);
        if (!exp || kd.n !== exp.n || kd.late !== exp.late || kd.weight !== exp.weight) {
          mismatches++;
          if (mismatches <= 3) console.error("kid mismatch", t, f.id, val, kd, exp);
        }
      }
    }
    // Also verify level 1 on `loc` when kids exist
    if (f.id === "loc" && res.kids.length) {
      const k0 = res.kids[0];
      const v0 = LT.Layer.parse(k0.ref).choices[0].value;
      const r1 = await k.call("layer.tree", { ref: k0.ref, limit: 200 });
      const sub = items.filter((it) => it.at[1] === v0);
      if (r1.total !== sub.length) mismatches++;
    }
  }
  ok(mismatches === 0, `200 random trees/declarations match brute-force oracle (mismatches=${mismatches})`);
}

async function testDeep5Games() {
  const k = await bootNode("layer-deep5");
  const ix = LT.Matter._state(k).ix;
  // Game 0 -> Game 1 -> Game 2 -> Game 3 -> Game 4 (5 deep via {part:true}, each with its own facet!)
  const paths = [["g0"], ["g1"], ["g2"], ["g3"], ["g4"]];
  const fids = ["f0", "f1", "f2", "f3", "f4"];
  for (let d = 0; d < 5; d++) {
    const facets = [{ id: fids[d], label: "Facet " + d, levels: [{ by: { fact: "k" + d } }] }];
    if (d < 4) facets.push({ id: "in" + d, label: "Inner " + d, levels: [{ by: { part: true } }] });
    const body = { v: "eus.layer/1", label: "Game " + d, kind: "game", facets };
    if (d < 4) body.parts = [{ ref: "/" + paths[d + 1][0], label: "Sub " + (d + 1) }];
    await k.call("layer.set", { path: paths[d], body });
  }
  // Place items at g4 (depth 4) with facts k0..k4
  for (let i = 0; i < 6; i++) {
    const body = {
      v: "eus.matter/1", kind: "game.play", text: "deep " + i,
      facts: [
        { k: "k0", v: i % 2 === 0 ? "red" : "blue", t: "text" },
        { k: "k4", v: i < 3 ? "bay1" : "bay2", t: "text" },
      ],
      acts: [{ id: "ok", label: "OK" }], weight: 1,
    };
    ix.add({ at: ["g4"], id: "d" + i, kind: "game.play", actSig: "ok", group: "", fromPub: pubOf(1), ts: Date.now(), due: 0, weight: 1, state: 0, body });
  }
  // Walk all 5 levels deep through `part` choices, then slice by g4's own facet `f4`
  let ref = "/g0";
  for (let d = 0; d < 4; d++) {
    const tr = await k.call("layer.tree", { ref, facet: "in" + d });
    ok(tr.total === 6 && tr.kids.length === 1 && tr.kids[0].object === true && tr.kids[0].n === 6, `deep5 step ${d} total=6 object=true`);
    ref = tr.kids[0].ref;
  }
  const leafObj = await k.call("layer.tree", { ref });
  ok(leafObj.self.label === "Game 4" && leafObj.facet === "f4" && leafObj.kids.length === 2, "deep5 reached Game 4 with its own facet f4");
  const bay1 = leafObj.kids.find((x) => x.label === "bay1");
  const bay1Slots = await LT.Layer.slots(k, bay1.ref, "open");
  ok(bay1.n === 3 && bay1Slots.length === 3 && leafObj.crumbs.length === 5, `deep5 bay1 n=3 crumbs=5 (got n=${bay1.n}, crumbs=${leafObj.crumbs.length})`);
  // Also filter at g0 BEFORE entering g1..g4: /g0~f0=red~in0=/g1...~f4=bay1 -> only i=0,2 (2 items!)
  const crossRef = `/g0~f0=red~in0=%2Fg1~in1=%2Fg2~in2=%2Fg3~in3=%2Fg4~f4=bay1`;
  const crossSlots = await LT.Layer.slots(k, crossRef, "open");
  ok(crossSlots.length === 2, `deep5 cross-depth filter f0=red & f4=bay1 -> 2 slots (got ${crossSlots.length})`);
}

async function testRefPileIsolation300() {
  const rng = makeRng(998877);
  const k = await bootNode("layer-pile300");
  const ix = LT.Matter._state(k).ix;
  const PUBS = [pubOf(10), pubOf(11), pubOf(12), pubOf(13)];
  const SIDES = ["ash", "north", "harbour"];
  const baseTs = Date.UTC(2026, 4, 1, 12, 0, 0);
  let leaks = 0, viewErrs = 0, listErrs = 0, passLeaks = 0;

  // Declare one object with multiple facets that split INSIDE the same pile!
  await k.call("layer.set", {
    path: ["arena"],
    body: {
      v: "eus.layer/1", label: "Arena",
      facets: [
        { id: "side", label: "Side", levels: [{ by: { fact: "side" } }] },
        { id: "who", label: "Who", levels: [{ by: { from: true } }] },
        { id: "day", label: "Day", levels: [{ by: { time: "day" } }] },
        { id: "seg", label: "Seg", levels: [{ by: { seg: 0 } }] },
      ],
    },
  });

  // Run 300 random cases where each case creates a fresh sub-realm with a single pile split by facets
  for (let c = 0; c < 300; c++) {
    const sub = "c" + c;
    const at = ["arena", sub];
    const n = 4 + Math.floor(rng() * 8);
    const created = [];
    for (let i = 0; i < n; i++) {
      const side = SIDES[Math.floor(rng() * SIDES.length)];
      const fromPub = PUBS[Math.floor(rng() * PUBS.length)];
      const dayOff = Math.floor(rng() * 3);
      const ts = baseTs + dayOff * 86400000 + i * 1000;
      const due = rng() < 0.5 ? Date.now() + (1 + Math.floor(rng() * 50)) * 60000 : 0;
      const id = `r${c}-${i}`;
      const body = {
        v: "eus.matter/1", kind: "arena.ask", text: `case ${c} #${i}`,
        facts: [{ k: "side", v: side, t: "text" }],
        acts: [{ id: "ok", label: "OK" }, { id: "no", label: "No" }],
        weight: i % 3, due,
      };
      const addRes = ix.add({ at, id, kind: "arena.ask", actSig: "ok,no", group: "", fromPub, ts, due, weight: i % 3, state: 0, body });
      created.push({ slot: addRes.slot, side, fromPub, day: LT.Layer._timeBucket(ts, "day"), due, ts });
    }
    // Choose a random facet ref targeting sub + a value that splits the SAME pile!
    const pick = c % 3;
    const ref = pick === 0
      ? `/arena~seg=${sub}~side=${SIDES[c % SIDES.length]}`
      : pick === 1
        ? `/arena~seg=${sub}~who=${PUBS[c % PUBS.length]}`
        : `/arena~seg=${sub}~day=${created[0].day}`;
    const expected = new Set(created.filter((x) => (
      pick === 0 ? x.side === SIDES[c % SIDES.length]
        : pick === 1 ? x.fromPub === PUBS[c % PUBS.length]
          : x.day === created[0].day
    )).map((x) => x.slot));

    const v = await k.call("matter.view", { ref, state: "open" });
    if (v.total !== expected.size) { viewErrs++; continue; }
    if (expected.size === 0) {
      if (v.piles.length !== 0) viewErrs++;
      continue;
    }
    if (v.piles.length !== 1 || v.piles[0].n !== expected.size || !v.piles[0].key.includes("|" + ref)) {
      viewErrs++; continue;
    }
    // Verify pile `one` and `due` come ONLY from matching slots
    const matchItems = created.filter((x) => expected.has(x.slot));
    const minDue = matchItems.reduce((m, x) => (x.due > 0 && (!m || x.due < m) ? x.due : m), 0);
    if (v.piles[0].due !== minDue) viewErrs++;
    const faceId = v.piles[0].one.id;
    if (!matchItems.some((x) => ix._get(x.slot, "id") === faceId)) viewErrs++;

    // Verify matter.list strictly returns only matching slots
    const listed = await k.call("matter.list", { pile: v.piles[0].key, state: "open", limit: 100 });
    if (listed.total !== expected.size || listed.items.length !== expected.size) listErrs++;

    // Check sense.read { pile } works on ref pile key on a sample of cases
    if (c < 5) {
      const sr = await k.call("sense.read", { pile: v.piles[0].key });
      ok(sr && typeof sr === "object" && "of" in sr, `sense.read accepts ref pile key (case ${c})`);
    }

    // Answer (270 cases) or pass (30 cases) the ref-scoped pile
    if (c % 10 === 9) {
      await k.call("matter.pass", { pile: v.piles[0].key, to: pubOf(99), note: "fwd" });
      for (const it of created) {
        const st = ix._get(it.slot, "state");
        if (expected.has(it.slot)) { if (st === 0) passLeaks++; }
        else { if (st !== 0 || ix.mineAns.has(it.slot)) passLeaks++; }
      }
    } else {
      const ans = await k.call("matter.answer", { pile: v.piles[0].key, act: "ok" });
      if (ans.n !== expected.size) leaks++;
      for (const it of created) {
        const st = ix._get(it.slot, "state");
        if (expected.has(it.slot)) { if (st === 0 || !ix.mineAns.has(it.slot)) leaks++; }
        else { if (st !== 0 || ix.mineAns.has(it.slot)) leaks++; }
      }
      if (c < 5) {
        const lg = await k.call("matter.log", { ref });
        ok(lg.items.some((x) => x.batch === ans.batch), `matter.log({ref}) includes matching batch (case ${c})`);
      }
    }
  }
  ok(viewErrs === 0, `300 ref-pile view counts/faces/due exact (errs=${viewErrs})`);
  ok(listErrs === 0, `300 ref-pile matter.list exact (errs=${listErrs})`);
  ok(leaks === 0, `270 ref-pile matter.answer left 0 outside slots touched (leaks=${leaks})`);
  ok(passLeaks === 0, `30 ref-pile matter.pass left 0 outside slots touched (leaks=${passLeaks})`);

  // Test round.list({ ref }) and layer.tree({ lens: 'round' })
  await k.call("round.open", { at: ["arena", "north"], title: "North Round", rule: { pass: "half" } });
  await k.call("round.open", { at: ["arena", "south"], title: "South Round", rule: { pass: "half" } });
  const rNorth = await k.call("round.list", { ref: "/arena~seg=north" });
  ok(rNorth.length === 1 && rNorth[0].title === "North Round", `round.list({ref}) filters to north (got ${rNorth.length})`);
  const rTree = await k.call("layer.tree", { ref: "/arena", facet: "seg", lens: "round" });
  ok(rTree.total === 2 && rTree.kids.length === 2, `layer.tree({lens:'round'}) groups 2 rounds (total=${rTree.total}, kids=${rTree.kids.length})`);
}

async function testPersonalAndEndorsement() {
  const me = await bootNode("layer-me");
  const peerA = await bootNode("layer-peerA");
  const peerB = await bootNode("layer-peerB");
  const peerC = await bootNode("layer-peerC");

  // 4. Personal division wins over public .layer, null removes it
  const pubDecl = { v: "eus.layer/1", label: "Public Club", facets: [{ id: "kind", label: "Kind", levels: [{ by: { kind: true } }] }] };
  const myDecl = { v: "eus.layer/1", label: "My Club", facets: [{ id: "who", label: "Who", levels: [{ by: { from: true } }] }] };
  await me.call("layer.set", { path: ["club"], body: pubDecl });
  let g = await me.call("layer.get", { path: ["club"] });
  ok(g.declared && !g.mine && g.body.label === "Public Club", "public .layer loaded");

  await me.call("layer.mine", { path: ["club"], body: myDecl });
  g = await me.call("layer.get", { path: ["club"] });
  const trMine = await me.call("layer.tree", { ref: "/club" });
  ok(g.declared && g.mine && trMine.self.mine && trMine.self.label === "My Club" && trMine.facet === "who", "personal division wins for me");

  await me.call("layer.mine", { path: ["club"], body: null });
  g = await me.call("layer.get", { path: ["club"] });
  ok(g.declared && !g.mine && g.body.label === "Public Club", "layer.mine null reverts to public .layer");

  // 5. Another version winning by endorsement (k.db.resolveJSON decides)
  for (const p of [peerA, peerB, peerC]) {
    await me.call("people.link", [p.id.traceid, p.id.pubHex, "friend"]);
  }
  await me.trust.setPathTags(["shared"], ["E:0:D:O:friend"]);
  const dA = { v: "eus.layer/1", label: "Version A", facets: [{ id: "kind", label: "K", levels: [{ by: { kind: true } }] }] };
  const dB = { v: "eus.layer/1", label: "Version B", facets: [{ id: "from", label: "F", levels: [{ by: { from: true } }] }] };
  await me.call("layer.set", { path: ["shared"], body: dA });
  ok((await me.call("layer.get", { path: ["shared"] })).body.label === "Version A", "initial version A before endorsement");
  const cB = await peerB.db.writeJSON(["shared", ".layer"], dB);
  const eC = await peerC.db.endorse(["shared", ".layer"], cB.hash, cB.meta || "");
  await me.blobs.put(await peerB.blobs.get(cB.hash));
  await me.ledger.merge(cB);
  await me.ledger.merge(eC);
  const gEnd = await me.call("layer.get", { path: ["shared"] });
  const trEnd = await me.call("layer.tree", { ref: "/shared" });
  ok(gEnd.body && gEnd.body.label === "Version B" && trEnd.self.label === "Version B", `endorsed version wins (got ${gEnd.body && gEnd.body.label})`);
}

async function testBelongingAndClaimed() {
  const k = await bootNode("layer-belong");
  const ix = LT.Matter._state(k).ix;
  const stranger = pubOf(501);
  const friend = pubOf(502);
  await k.call("people.link", ["friend@x", friend, "friend"]);

  await k.call("layer.set", { path: ["world"], body: { v: "eus.layer/1", label: "World", accepts: { from: "any" }, facets: [{ id: "path", label: "Path", levels: [{ by: { seg: 0 } }] }] } });
  await k.call("layer.set", { path: ["world", "guild"], body: { v: "eus.layer/1", label: "Guild", accepts: { from: "friend" }, facets: [{ id: "kind", label: "Kind", levels: [{ by: { kind: true } }] }] } });

  // Stranger claims belonging to /world/guild -> only in `claimed`, NOT in total/kids!
  const bStranger = { v: "eus.matter/1", kind: "guild.ask", text: "let me in", facts: [], acts: [{ id: "ok", label: "OK" }], weight: 1, in: [["world", "guild"]] };
  ix.add({ at: ["outside"], id: "s1", kind: "guild.ask", actSig: "ok", group: "", fromPub: stranger, ts: Date.now(), due: 0, weight: 1, state: 0, body: bStranger });
  let tr = await k.call("layer.tree", { ref: "/world/guild" });
  ok(tr.total === 0 && tr.claimed === 1 && tr.kids.length === 0, `stranger item only in claimed (total=${tr.total}, claimed=${tr.claimed})`);

  // Friend claims belonging to /world/guild -> accepted!
  const bFriend = { v: "eus.matter/1", kind: "guild.ask", text: "friend ask", facts: [], acts: [{ id: "ok", label: "OK" }], weight: 2, in: [["world", "guild"]] };
  ix.add({ at: ["outside"], id: "f1", kind: "guild.ask", actSig: "ok", group: "", fromPub: friend, ts: Date.now(), due: 0, weight: 2, state: 0, body: bFriend });
  tr = await k.call("layer.tree", { ref: "/world/guild" });
  ok(tr.total === 1 && tr.claimed === 1 && tr.kids.length === 1 && tr.kids[0].n === 1, `friend accepted, stranger still claimed (total=${tr.total}, claimed=${tr.claimed})`);

  // Item already under /world/sub AND claiming in: [["world"], ["world", "guild"]] -> counted ONCE at /world!
  const bDup = { v: "eus.matter/1", kind: "guild.ask", text: "dup", facts: [], acts: [{ id: "ok", label: "OK" }], weight: 1, in: [["world"], ["world", "guild"]] };
  ix.add({ at: ["world", "sub"], id: "d1", kind: "guild.ask", actSig: "ok", group: "", fromPub: friend, ts: Date.now(), due: 0, weight: 1, state: 0, body: bDup });
  const trWorld = await k.call("layer.tree", { ref: "/world" });
  // /world has: d1 (by path under /world/sub) + f1 (via accepted in -> /world/guild under /world) = 2 total (NOT 3!)
  ok(trWorld.total === 2, `common ancestor counts each item once (total=${trWorld.total})`);
}

async function testHostileAndBudget() {
  const k = await bootNode("layer-hostile");
  const ix = LT.Matter._state(k).ix;

  // 7a. Object cycle: /cycA -> /cycB -> /cycA must cut cleanly
  await k.call("layer.set", { path: ["cycA"], body: { v: "eus.layer/1", label: "A", facets: [{ id: "p", label: "Parts", levels: [{ by: { part: true } }] }], parts: [{ ref: "/cycB" }] } });
  await k.call("layer.set", { path: ["cycB"], body: { v: "eus.layer/1", label: "B", facets: [{ id: "p", label: "Parts", levels: [{ by: { part: true } }] }], parts: [{ ref: "/cycA" }] } });
  ix.add({ at: ["cycA"], id: "a1", kind: "c.x", actSig: "ok", group: "", fromPub: pubOf(1), ts: Date.now(), due: 0, weight: 1, state: 0 });
  ix.add({ at: ["cycB"], id: "b1", kind: "c.x", actSig: "ok", group: "", fromPub: pubOf(1), ts: Date.now(), due: 0, weight: 1, state: 0 });
  const trA = await k.call("layer.tree", { ref: "/cycA", facet: "p" });
  const trCycle = await k.call("layer.tree", { ref: "/cycA~p=%2FcycB~p=%2FcycA", facet: "p" });
  ok(trA.total === 2 && trA.kids.length === 1 && trCycle.total === 0, `object cycle cut cleanly (A=${trA.total}, cyc=${trCycle.total})`);

  // 7b. Prototype pollution, size cap & 12x12 cap
  const bigFacets = Array.from({ length: 16 }, (_, i) => ({
    id: i === 0 ? "__proto__" : i === 1 ? "constructor" : "f" + i,
    levels: Array.from({ length: 15 }, (_, j) => ({ by: { kind: true }, names: j === 0 ? JSON.parse('{"__proto__":"evil","constructor":"evil","ok":"OK"}') : undefined })),
  }));
  const norm = LT.Layer.normDecl({ v: "eus.layer/1", facets: bigFacets });
  ok(norm.facets.length === 12 && norm.facets.every((f) => f.levels.length === 12 && f.id !== "__proto__" && f.id !== "constructor"), "hostile decl capped at 12x12 and stripped __proto__/constructor");
  let threwBig = false;
  try { LT.Layer.normDecl({ v: "eus.layer/1", label: "x".repeat(40000), facets: [] }); } catch { threwBig = true; }
  ok(threwBig, "oversized declaration (>32KB) rejected");
  ok(!("evil" in ({})), "Object.prototype untouched");
  let threwProto = false;
  try { LT.Layer.parse("/__proto__/x"); } catch { threwProto = true; }
  ok(threwProto, "parse rejects __proto__ path segment");

  // 7c. 1e5 distinct values capped at 200 + 1 counted rest
  await k.call("layer.set", { path: ["card"], body: { v: "eus.layer/1", label: "Card", facets: [{ id: "who", label: "Who", levels: [{ by: { from: true } }] }] } });
  const now = Date.now();
  for (let i = 0; i < 100000; i++) {
    ix.add({ at: ["card"], id: "u" + i, kind: "card.k", actSig: "ok", group: "", fromPub: pubOf(1000 + i), ts: now, due: 0, weight: 1, state: 0, skipPathMap: true });
  }
  const trCard = await k.call("layer.tree", { ref: "/card", facet: "who", limit: 300 });
  const restKid = trCard.kids.find((x) => x.rest);
  ok(trCard.total === 100000 && trCard.kids.length === 201 && restKid && restKid.n === 99800, `1e5 distinct values -> 200 kids + rest=99800 (kids=${trCard.kids.length}, rest=${restKid && restKid.n})`);

  // 7d. Fact budget (> 2000 uncached matters -> exact: false + placed count)
  await k.call("layer.set", { path: ["fb"], body: { v: "eus.layer/1", label: "FB", facets: [{ id: "s", label: "S", levels: [{ by: { fact: "side" } }] }] } });
  for (let i = 0; i < 2500; i++) {
    // Do NOT pass body so it misses LRU and hits k.db.resolveJSON budget!
    ix.add({ at: ["fb"], id: "fb" + i, kind: "fb.k", actSig: "ok", group: "", fromPub: pubOf(1), ts: now, due: 0, weight: 1, state: 0, skipPathMap: true });
  }
  const trFB = await k.call("layer.tree", { ref: "/fb", facet: "s" });
  ok(trFB.exact === false && trFB.placed === 2000 && trFB.total === 2500, `fact budget caps reads -> exact:false, placed=2000, total=2500 (got exact=${trFB.exact}, placed=${trFB.placed}, total=${trFB.total})`);
}

async function testScaleBenchmarks() {
  // 8. 1M items / 20k realms timings: path facet < 40 ms, seg/kind over 100k < 400 ms sliced, warm < 5 ms
  const k = await bootNode("layer-scale1m");
  const ix = LT.Matter._state(k).ix;
  ix.sourceBudget = 2e6;
  ix.realmBudget = 2e6;
  const TOPS = ["home", "historymap", "city", "work", "apps"]; // 5 top realms
  const SUBS = ["n", "s", "e", "w"];                           // 4 sub realms each = 20 mid realms
  const PER = 1000;                                            // 20 * 1000 = 20,000 leaf realms!
  const KINDS = ["g.move", "g.rule", "g.build", "c.road", "c.water", "h.door", "h.bot", "w.leave"];
  const PUBS = Array.from({ length: 64 }, (_, i) => pubOf(5000 + i));
  const realms = [];
  for (const t of TOPS) for (const s of SUBS) for (let j = 0; j < PER; j++) realms.push([t, s, "r" + j]);
  const R = realms.length; // 20,000
  const N = 1000000;
  const now = Date.now();
  const tIngest0 = nowPerf();
  for (let i = 0; i < N; i++) {
    const r = i % R;
    ix.add({
      at: realms[r], id: "m" + i, kind: KINDS[i & 7], actSig: "ok", group: "",
      fromPub: PUBS[i & 63], ts: now - (i % 100000), due: (i % 97 === 0) ? now - 1000 : 0,
      weight: i & 3, state: 0, skipPathMap: true,
    });
  }
  const ingestMs = nowPerf() - tIngest0;

  // Declare facets on /historymap (200k items across 4,000 realms) and /historymap/n (50k) + /city (200k)
  // Also declare /scale100k? Wait: /historymap/n + /historymap/s has 100k items! Or let's declare on /historymap (200k items) and /city/n + sub (50k..200k)!
  // Let's also check /historymap (200k items >= 100k items!) for seg & kind facets!
  await k.call("layer.set", {
    path: ["historymap"],
    body: {
      v: "eus.layer/1", label: "HistoryMap",
      facets: [
        { id: "path", label: "Region", levels: [{ by: { seg: 0 } }] },
        { id: "seg", label: "Zone", levels: [{ by: { seg: 1 } }] },
        { id: "kind", label: "Kind", levels: [{ by: { kind: true } }] },
      ],
    },
  });

  // Path facet over 1M items (root, mid, leaf): must be < 40 ms
  const tP0 = nowPerf();
  const pRoot = await k.call("layer.tree", { ref: "" });
  const pathRootMs = nowPerf() - tP0;
  const tP1 = nowPerf();
  const pMid = await k.call("layer.tree", { ref: "/historymap/n" }); // 1,000 direct children!
  const pathMidMs = nowPerf() - tP1;
  ok(pRoot.total === N && pathRootMs < 40, `1M path facet root < 40ms (${pathRootMs.toFixed(2)}ms, total=${pRoot.total})`);
  ok(pMid.total === 50000 && pathMidMs < 40, `1M path facet mid (1k kids) < 40ms (${pathMidMs.toFixed(2)}ms, total=${pMid.total})`);

  // seg & kind facets over 200k items (/historymap) in a 1M-item store: cold < 400 ms sliced, warm < 5 ms
  const tSeg0 = nowPerf();
  const fSeg = await k.call("layer.tree", { ref: "/historymap", facet: "seg", limit: 250 });
  const segColdMs = nowPerf() - tSeg0;
  const tSegW0 = nowPerf();
  const fSegWarm = await k.call("layer.tree", { ref: "/historymap", facet: "seg", limit: 250 });
  const segWarmMs = nowPerf() - tSegW0;

  const tKind0 = nowPerf();
  const fKind = await k.call("layer.tree", { ref: "/historymap", facet: "kind" });
  const kindColdMs = nowPerf() - tKind0;
  const tKindW0 = nowPerf();
  const fKindWarm = await k.call("layer.tree", { ref: "/historymap", facet: "kind" });
  const kindWarmMs = nowPerf() - tKindW0;

  console.log(`scale1M(20k realms): ingest=${ingestMs.toFixed(0)}ms pathRoot=${pathRootMs.toFixed(2)}ms pathMid(1kKids)=${pathMidMs.toFixed(2)}ms seg200k(cold=${segColdMs.toFixed(2)}ms warm=${segWarmMs.toFixed(2)}ms) kind200k(cold=${kindColdMs.toFixed(2)}ms warm=${kindWarmMs.toFixed(2)}ms)`);
  ok(fSeg.total === 200000 && fSeg.kids.length === 201 && segColdMs < 400, `seg facet over 200k items (1M store) < 400ms (${segColdMs.toFixed(2)}ms)`);
  ok(fSegWarm.total === 200000 && segWarmMs < 5, `seg facet warm < 5ms (${segWarmMs.toFixed(2)}ms)`);
  ok(fKind.total === 200000 && fKind.kids.length === 8 && kindColdMs < 400, `kind facet over 200k items (1M store) < 400ms (${kindColdMs.toFixed(2)}ms)`);
  ok(fKindWarm.total === 200000 && kindWarmMs < 5, `kind facet warm < 5ms (${kindWarmMs.toFixed(2)}ms)`);
}

async function main() {
  await testRandomOracle200();
  await testDeep5Games();
  await testRefPileIsolation300();
  await testPersonalAndEndorsement();
  await testBelongingAndClaimed();
  await testHostileAndBudget();
  await testScaleBenchmarks();
  console.log(`\nlayer: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
