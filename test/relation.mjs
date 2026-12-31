// node test/relation.mjs — core/relation.js: API contract, determinism, 520-case randomized
// property test (preview == actual Trust.policyFor after apply + undo), and full-scale
// benchmark (100,000 contacts, 1,000,000 vouch edges, 2,000 tags, 5,000 law paths).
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/relation.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/pace.js", "net/live.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const pubOf = (i) => (Math.imul(i + 1, 2654435761) >>> 0).toString(16).padStart(8, "0").repeat(8);

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k._bondConfirmWord = async () => true;
  await k.call("bond.word", { sign: true });
  return k;
}

function dirScore(law) {
  if (!law || law.cut) return 0;
  let m = 0;
  if ("SET".includes(law.mode)) m |= 1;
  if ("RET".includes(law.mode)) m |= 2;
  if (law.mode === "T") m |= 4;
  return m;
}

/** Ground-truth diff computed strictly from real Trust.policyFor() before vs after. */
function groundTruthDiff(beforePolicies, afterPolicies, peers) {
  let gainPeople = 0, gainPaths = 0, losePeople = 0, losePaths = 0;
  let faster = 0, slower = 0, introduces = 0, jobsBefore = 0, jobsAfter = 0;
  for (const pub of peers) {
    const bm = new Map((beforePolicies.get(pub).paths || []).map((x) => [x.path, x]));
    const am = new Map((afterPolicies.get(pub).paths || []).map((x) => [x.path, x]));
    const keys = new Set([...bm.keys(), ...am.keys()]);
    let pG = 0, pL = 0, pI = 0;
    for (const pk of keys) {
      const b = bm.get(pk) || null, a = am.get(pk) || null;
      const bOn = !!(b && !b.cut), aOn = !!(a && !a.cut);
      if (bOn) jobsBefore++;
      if (aOn) jobsAfter++;
      const bs = dirScore(b), as = dirScore(a);
      if ((as & ~bs) !== 0) pG++;
      if ((bs & ~as) !== 0) pL++;
      if (bOn && aOn) {
        if (a.freq < b.freq) faster++;
        else if (a.freq > b.freq) slower++;
      }
      if ((!bOn || b.mode !== "T") && aOn && a.mode === "T") pI++;
    }
    if (pG) { gainPeople++; gainPaths += pG; }
    if (pL) { losePeople++; losePaths += pL; }
    if (pI) introduces++;
  }
  return { gainPeople, gainPaths, losePeople, losePaths, faster, slower, introduces, jobsBefore, jobsAfter };
}

async function main() {
  // ---- 1. Real Kernel API: map, table, person, find, health, apply & undo ------------------
  const k = await bootNode("rel-main");
  const peers = [];
  for (let i = 0; i < 12; i++) {
    const p = { pub: pubOf(100 + i), tid: `p${i}@x` };
    peers.push(p);
    const tags = i < 4 ? ["friend"] : i < 8 ? ["friend", "work"] : i < 10 ? ["family"] : ["team"];
    await k.trust.setPeer(p.tid, p.pub, tags, { laws: false });
  }
  // Enable T (intro authority) on topic for friend so derived contacts have a live premise!
  await k.trust.setTagLaw(["topic"], "friend", { mode: "T", freq: 1800, xfer: "L", audit: "O" });
  // Add a derived intro chain: p0 -> p100 -> p101
  const pIntro1 = { pub: pubOf(500), tid: "intro1@x" };
  const pIntro2 = { pub: pubOf(501), tid: "intro2@x" };
  await k.trust.setPeer(pIntro1.tid, pIntro1.pub, ["friend"], { laws: false, via: peers[0].pub, depth: 1, at: "topic", cap: "T:1800:L:O" });
  await k.trust.setPeer(pIntro2.tid, pIntro2.pub, ["friend"], { laws: false, via: pIntro1.pub, depth: 2, at: "topic", cap: "E:3600:L:O" });

  // Add vouch docs from p0, p1 vouching for p2 and p3
  for (const src of [peers[0], peers[1]]) {
    const vDoc = { share: ["friend"], people: { [peers[2].pub]: { tid: peers[2].tid, tags: ["friend"] }, [peers[3].pub]: { tid: peers[3].tid, tags: ["friend"] } } };
    const vh = await k.blobs.putJSON(vDoc);
    // Merge as src's own claim in ledger (unsigned test shortcut via tree.set? Use real Identity for vouches!)
    const srcId = await LT.deriveIdentity(["v" + src.tid, "a", "b"], src.tid);
    await k.trust.setPeer(srcId.traceid, srcId.pubHex, ["friend"], { laws: false });
    await k.ledger.claim(srcId, ["contact", srcId.traceid, srcId.pubHex, "vouch"], vh);
    k.trust.updateVouch(srcId.pubHex, vDoc);
  }

  // Add a key grant expiring in 5 days + an everyone path + an empty tag
  await k.call("key.grant", { to: peers[0].pub, tid: peers[0].tid, role: "editor", on: ["topic/harbour"], can: ["write"], ttl: 5 * 86400000 });
  await k.trust.setTagLaw(["topic", "public"], "everyone", { mode: "R", freq: 3600, xfer: "L", audit: "O" });
  await k.trust.setTagLaw(["store"], "ghost_tag", { mode: "S", freq: 3600, xfer: "L", audit: "O" });

  // 1a. relation.map across all 5 lenses + determinism + limit cap
  for (const lens of ["circle", "intro", "vouch", "bond", "key"]) {
    const m1 = await k.call("relation.map", { lens, limit: 5 });
    const m2 = await k.call("relation.map", { lens, limit: 5 });
    ok(m1.lens === lens && m1.nodes.length <= 5, `map(${lens}) respects limit=5 (got ${m1.nodes.length})`);
    ok(JSON.stringify(m1) === JSON.stringify(m2), `map(${lens}) clustering & order are 100% deterministic`);
  }
  const mCircle = await k.call("relation.map", { lens: "circle", limit: 200 });
  ok(mCircle.nodes.some((n) => n.id === "tag:friend" && n.kind === "group" && n.n >= 8), "circle map groups by tag");
  const mZoom = await k.call("relation.map", { lens: "circle", focus: "tag:friend", limit: 4 });
  ok(mZoom.nodes.length <= 4 && mZoom.crumbs.length === 1 && mZoom.crumbs[0].id === "tag:friend", "circle zoom shards deterministically under limit");
  const mQ = await k.call("relation.map", { lens: "circle", q: "p3", limit: 20 });
  ok(mQ.nodes.some((n) => n.kind === "person" && n.pub === peers[3].pub), "map search q finds matching person");

  // 1b. relation.table: roots & drill-down + cell inheritance
  const tb0 = await k.call("relation.table", { at: [] });
  ok(tb0.cols.some((c) => c.path.join("/") === "topic") && tb0.rows.some((r) => r.tag === "friend"), "table(at:[]) lists roots and tags");
  const cFriendTopic = tb0.cells["friend\ntopic"];
  ok(cFriendTopic && cFriendTopic.mode === "T" && cFriendTopic.own === true && cFriendTopic.body === "L", "table cell matches friend T law on topic");
  const tbSub = await k.call("relation.table", { at: ["topic"] });
  ok(tbSub.cols.some((c) => c.path.join("/") === "topic/public"), "table(at:['topic']) drills into child realms");
  ok(tbSub.cells["everyone\ntopic/public"] && tbSub.cells["everyone\ntopic/public"].mode === "R" && tbSub.cells["everyone\ntopic/public"].own === true,
    "table sub-cell shows explicit everyone law");
  ok(tbSub.cells["friend\ntopic/public"] && tbSub.cells["friend\ntopic/public"].mode === null,
    "explicit child node without friend acts as fence (mode: null)");

  // 1c. relation.person: via chain, vouchers, grants, reach with exact `why`
  const pDet = await k.call("relation.person", { pub: pIntro2.pub });
  ok(pDet.via.length === 2 && pDet.via[0].pub === peers[0].pub && pDet.via[1].pub === pIntro1.pub,
    `person().via resolves full introducer chain (${pDet.via.length})`);
  ok(pDet.reach.some((r) => r.path.join("/") === "topic" && r.why && r.why.kind === "intro"),
    "person().reach explains derived reach with why.kind='intro'");
  const pDirect = await k.call("relation.person", { pub: peers[2].pub });
  ok(pDirect.vouchers.length >= 2 && pDirect.of >= 2, `person().vouchers lists real vouchers (${pDirect.vouchers.length}/${pDirect.of})`);
  ok(pDirect.reach.some((r) => r.path.join("/") === "topic" && r.why && r.why.kind === "tag" && r.why.name === "friend"),
    "person().reach names exact tag and path in why");
  const pEditor = await k.call("relation.person", { pub: peers[0].pub });
  ok(pEditor.grants.given.length === 1 && pEditor.grants.given[0].role === "editor", "person().grants.given lists issued grants");

  // 1d. relation.find: path write capability & tag & pagination
  const canWriteTopic = await k.call("relation.find", { where: { at: ["topic"], can: "write" }, limit: 5 });
  ok(canWriteTopic.total >= 10 && canWriteTopic.items.length === 5 && canWriteTopic.next === "5",
    `find(at:topic, can:write) returns exact paginated matches (total=${canWriteTopic.total})`);
  const findWork = await k.call("relation.find", { where: { tags: ["work"] }, limit: 20 });
  ok(findWork.total === 4, `find(tags:['work']) returns 4 members (got ${findWork.total})`);

  // 1e. relation.health: factual items with counts, changes, and ZERO advice wording
  const health = await k.call("relation.health");
  ok(Array.isArray(health) && health.some((h) => h.kind === "expiring_grants" && h.n >= 1), "health reports expiring grants");
  ok(health.some((h) => h.kind === "empty_tags" && h.n >= 1), "health reports empty tags");
  ok(health.some((h) => h.kind === "open_everyone" && h.n >= 1 && Array.isArray(h.changes) && h.changes.length >= 1), "health reports paths open to everyone with exact changes");
  ok(health.every((h) => !/\b(should|recommend|please|warning|advise|must)\b/i.test(h.text)), "health texts are neutral facts with zero advice");

  // 1f. relation.apply + relation.undo (signed one step back for law + peer + grant!)
  const docBeforeApply = JSON.stringify(await k.trust.readPolicyDoc());
  const p9TagsBefore = (await k.trust.tagsOf(peers[9].pub)).filter((t) => !LT.isThreadTag(t)).sort().join(",");
  const appRes = await k.call("relation.apply", {
    changes: [
      { path: ["store", "photos"], tag: "family", patch: { mode: "E", freq: 900, xfer: "D", audit: "O" } },
      { pub: peers[9].pub, tags: ["family", "work"] },
      { grant: { to: peers[4].pub, tid: peers[4].tid, role: "runner", on: ["store"], can: ["read"], ttl: 3600000 } },
    ],
  });
  ok(appRes && appRes.batch, "relation.apply returned batch id");
  ok((await k.trust.tagsOf(peers[9].pub)).includes("work"), "apply updated peer tags");
  ok((await k.trust.readPolicyDoc())["store\nphotos"], "apply wrote new path law");
  const undoRes = await k.call("relation.undo", { batch: appRes.batch });
  ok(undoRes.ok && undoRes.reverted === 3, "relation.undo reverted all 3 changes");
  ok(JSON.stringify(await k.trust.readPolicyDoc()) === docBeforeApply, "undo restored exact prior policyDoc");
  ok((await k.trust.tagsOf(peers[9].pub)).filter((t) => !LT.isThreadTag(t)).sort().join(",") === p9TagsBefore, "undo restored exact prior peer tags");

  // ---- 2. 520-case Randomized Property Test: preview == actual Trust.policyFor after apply ---
  const kProp = await bootNode("rel-prop");
  // Reset policy to clean controlled root set for randomized testing
  await kProp.trust.writePolicyDoc({ hub: ["E:3600:L:O:friend"], topic: ["E:1800:L:O:friend"] });
  const pTags = ["friend", "family", "work", "team", "club"];
  const pPaths = [["hub"], ["hub", "game"], ["hub", "game", "map1"], ["topic"], ["topic", "local"], ["store"], ["store", "docs"], ["profile"]];
  const pModes = ["S", "R", "E", "T"];
  const pFreqs = [60, 600, 3600, 86400];
  const propPeers = [];
  let rng = 123456789;
  const rnd = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];

  for (let i = 0; i < 14; i++) {
    const pub = pubOf(900 + i), tid = `rp${i}@x`;
    const ts = [pick(pTags)];
    if (rnd() < 0.5) ts.push(pick(pTags));
    await kProp.call("people.set", [tid, pub, [...new Set(ts)]]);
    propPeers.push(pub);
  }

  // Include all peers currently in kProp.trust (including seeded foundation@myeus) so ground truth matches full directory!
  for (const pub of await kProp.trust.taggedPubs()) if (!propPeers.includes(pub)) propPeers.push(pub);
  // Pre-adopt preset tags so people.set inside apply does not inject unexpected preset root laws during property test.
  for (const t of pTags) await kProp.trust.adoptTag(t).catch(() => {});
  let propMismatches = 0;
  const CASES = 520;
  for (let c = 0; c < CASES; c++) {
    const changes = [];
    const kind = rnd();
    if (kind < 0.8) {
      const path = pick(pPaths);
      const tag = rnd() < 0.1 ? "everyone" : pick(pTags);
      const action = rnd();
      const patch = action < 0.2 ? null
        : action < 0.35 ? { mode: null }
        : { mode: pick(pModes), freq: pick(pFreqs), xfer: rnd() < 0.5 ? "L" : "D", audit: rnd() < 0.7 ? "O" : "R" };
      changes.push({ path, tag, patch });
    } else {
      const pub = pick(propPeers.slice(0, 10)); // direct peers
      const ts = [pick(pTags)];
      if (rnd() < 0.5) ts.push(pick(pTags));
      changes.push({ pub, tags: [...new Set(ts)] });
    }

    const docBefore = JSON.stringify(await kProp.trust.readPolicyDoc());
    const prev = await kProp.call("relation.preview", { changes });
    if (JSON.stringify(await kProp.trust.readPolicyDoc()) !== docBefore) {
      propMismatches++;
      console.error("Preview mutated policyDoc at case", c);
      break;
    }

    // Actual before via real Trust.policyFor
    const beforePols = new Map();
    for (const pub of propPeers) beforePols.set(pub, await kProp.trust.policyFor(pub));
    // Apply changes (skip reconcileDerived side-effects on caps by keeping topic T or resetting via undo every 25 cases)
    const { batch } = await kProp.call("relation.apply", { changes });
    const afterPols = new Map();
    for (const pub of propPeers) afterPols.set(pub, await kProp.trust.policyFor(pub));

    const truth = groundTruthDiff(beforePols, afterPols, propPeers);
    const eq = prev.gain.people === truth.gainPeople
      && prev.gain.paths === truth.gainPaths
      && prev.lose.people === truth.losePeople
      && prev.lose.paths === truth.losePaths
      && prev.faster === truth.faster
      && prev.slower === truth.slower
      && prev.introduces === truth.introduces
      && (prev.jobs.after - prev.jobs.before) === (truth.jobsAfter - truth.jobsBefore);
    if (!eq) {
      propMismatches++;
      if (propMismatches <= 3) console.error("Prop mismatch at case", c, { changes, prev, truth });
    }
    if (c % 25 === 24) await kProp.call("relation.undo", { batch });
  }
  ok(propMismatches === 0, `randomized property test: preview == actual Trust.policyFor across ${CASES} cases (mismatches=${propMismatches})`);

  // ---- 3. Full-Scale Performance & Memory Benchmark ----------------------------------------
  // 100,000 contacts, 1,000,000 vouch edges, 2,000 tags, 5,000 law paths!
  const kScale = await bootNode("rel-scale");
  const N_CONTACTS = 100_000, N_VOUCHES = 1_000_000, N_TAGS = 2_000, N_PATHS = 5_000;
  const tagNames = Array.from({ length: N_TAGS }, (_, i) => "t" + i);
  const contacts = new Array(N_CONTACTS);
  for (let i = 0; i < N_CONTACTS; i++) {
    const tA = tagNames[i % N_TAGS];
    const tB = tagNames[(i * 7 + 3) % 200]; // 200 popular tags + 1,800 long-tail tags
    const via = i >= 2000 && (i % 5 === 0) ? pubOf(i % 2000) : "";
    contacts[i] = { pub: pubOf(i), tid: `u${i}@x`, tags: tA === tB ? [tA] : [tA, tB], via, depth: via ? 1 : 0, at: via ? "topic" : "", ts: Date.now() - (i % 200) * 86400000 };
  }
  // 1,000,000 vouch edges: 50,000 contacts each vouching for 20 deterministic targets
  const vouches = new Array(50_000);
  for (let i = 0; i < 50_000; i++) {
    const arr = new Int32Array(20);
    for (let j = 0; j < 20; j++) arr[j] = (i * 13 + j * 97 + 1) % N_CONTACTS;
    vouches[i] = { srcId: i, targets: arr };
  }
  // 5,000 law paths across 7 roots & 2-3 levels deep
  const roots = ["hub", "contact", "profile", "activity", "store", "topic", "key"];
  const policy = {
    hub: ["E:3600:L:O:t0", "E:3600:L:O:t1"],
    topic: ["E:1800:L:O:t0", "R:3600:L:O:t2"],
    store: ["E:3600:D:O:t3"],
    profile: ["E:86400:D:O:t0"],
  };
  for (let i = 4; i < N_PATHS; i++) {
    const r = roots[i % roots.length];
    const sub = "g" + (i % 50);
    const leaf = "p" + i;
    const pKey = i < 350 ? `${r}\n${sub}` : `${r}\n${sub}\n${leaf}`;
    policy[pKey] = [`E:3600:L:O:${tagNames[i % N_TAGS]}`];
  }

  if (globalThis.gc) globalThis.gc();
  const memBefore = process.memoryUsage().heapUsed;
  const loadStats = await LT.Relation.loadBulk(kScale, { contacts, vouches, policy });
  const memAfter = process.memoryUsage().heapUsed;
  const heapMb = ((memAfter - memBefore) / (1024 * 1024)).toFixed(1);

  ok(loadStats.contacts === N_CONTACTS && loadStats.vouchEdges === N_VOUCHES && loadStats.tags === N_TAGS && loadStats.paths >= N_PATHS - 10,
    `scale dataset loaded: ${loadStats.contacts} contacts, ${loadStats.vouchEdges} vouches, ${loadStats.tags} tags, ${loadStats.paths} paths`);
  ok(loadStats.slices > 0, `bulk load yielded across ${loadStats.slices} slices (maxSlice=${loadStats.maxSliceMs.toFixed(1)}ms)`);

  // Warm-up one call to ensure lazy caches (vouch clusters, intro sizes) are warm, then time!
  await kScale.call("relation.map", { lens: "circle", limit: 200 });
  await kScale.call("relation.map", { lens: "intro", limit: 200 });
  await kScale.call("relation.map", { lens: "vouch", limit: 200 });

  const bench = async (fn) => {
    const t0 = performance.now();
    const res = await fn();
    return { ms: performance.now() - t0, res };
  };

  const bMapCircle = await bench(() => kScale.call("relation.map", { lens: "circle", limit: 200 }));
  const bMapZoom = await bench(() => kScale.call("relation.map", { lens: "circle", focus: "tag:t0", limit: 200 }));
  const bMapIntro = await bench(() => kScale.call("relation.map", { lens: "intro", limit: 200 }));
  const bMapVouch = await bench(() => kScale.call("relation.map", { lens: "vouch", limit: 200 }));
  const bTableTop = await bench(() => kScale.call("relation.table", { at: [], tags: tagNames.slice(0, 20) }));
  const bTableSub = await bench(() => kScale.call("relation.table", { at: ["topic"], tags: tagNames.slice(0, 20) }));
  const bPrevTag = await bench(() => kScale.call("relation.preview", {
    changes: [{ path: ["topic"], tag: "t0", patch: { mode: "T", freq: 600, xfer: "D", audit: "O" } }],
  }));
  const bPrevEveryone = await bench(() => kScale.call("relation.preview", {
    changes: [{ path: ["store"], tag: "everyone", patch: { mode: "R", freq: 3600, xfer: "L", audit: "O" } }],
  }));
  const bFindWrite = await bench(() => kScale.call("relation.find", { where: { at: ["topic"], can: "write" }, limit: 50 }));

  // Incremental single-change update timing (proving O(k) patch, never full rebuild!)
  const scaleState = await LT.Relation.ensureIndex(kScale);
  const bIncPerson = await bench(() => LT.Relation.patchPersonInIndex(scaleState, pubOf(42), "u42@x", ["t0", "t1", "t99"], null));
  const bIncPolicy = await bench(() => LT.Relation.patchPolicyInIndex(scaleState, "topic\ng1", ["E:600:D:O:t0"]));
  const bIncVouch = await bench(() => LT.Relation.patchVouchInIndex(scaleState, pubOf(42), [pubOf(1), pubOf(2), pubOf(3)]));

  console.log("# SCALE (100k contacts, 1M vouches, 2k tags, 5k paths):", JSON.stringify({
    heapDeltaMb: Number(heapMb),
    slices: loadStats.slices,
    maxSliceMs: Number(loadStats.maxSliceMs.toFixed(1)),
    mapCircleMs: Number(bMapCircle.ms.toFixed(2)),
    mapZoomMs: Number(bMapZoom.ms.toFixed(2)),
    mapIntroMs: Number(bMapIntro.ms.toFixed(2)),
    mapVouchMs: Number(bMapVouch.ms.toFixed(2)),
    tableTopMs: Number(bTableTop.ms.toFixed(2)),
    tableSubMs: Number(bTableSub.ms.toFixed(2)),
    previewTagMs: Number(bPrevTag.ms.toFixed(2)),
    previewEveryoneMs: Number(bPrevEveryone.ms.toFixed(2)),
    findWriteMs: Number(bFindWrite.ms.toFixed(2)),
    incPersonMs: Number(bIncPerson.ms.toFixed(3)),
    incPolicyMs: Number(bIncPolicy.ms.toFixed(3)),
    incVouchMs: Number(bIncVouch.ms.toFixed(3)),
  }));

  ok(bMapCircle.ms < 40 && bMapCircle.res.nodes.length <= 200, `warm map(circle) < 40ms (${bMapCircle.ms.toFixed(2)}ms)`);
  ok(bMapZoom.ms < 40 && bMapZoom.res.nodes.length <= 200, `warm map(zoom) < 40ms (${bMapZoom.ms.toFixed(2)}ms)`);
  ok(bMapIntro.ms < 40 && bMapIntro.res.nodes.length <= 200, `warm map(intro) < 40ms (${bMapIntro.ms.toFixed(2)}ms)`);
  ok(bMapVouch.ms < 40 && bMapVouch.res.nodes.length <= 200, `warm map(vouch) < 40ms (${bMapVouch.ms.toFixed(2)}ms)`);
  ok(bTableTop.ms < 40 && bTableSub.ms < 40, `warm table < 40ms (top=${bTableTop.ms.toFixed(2)}ms, sub=${bTableSub.ms.toFixed(2)}ms)`);
  ok(bPrevTag.ms < 100 && bPrevTag.res.introduces > 0, `preview(tag) < 100ms (${bPrevTag.ms.toFixed(2)}ms, introduces=${bPrevTag.res.introduces})`);
  ok(bPrevEveryone.ms < 100 && bPrevEveryone.res.gain.people > 0, `preview(everyone on 100k) < 100ms (${bPrevEveryone.ms.toFixed(2)}ms, gain=${bPrevEveryone.res.gain.people})`);
  ok(bIncPerson.ms < 5 && bIncPolicy.ms < 5 && bIncVouch.ms < 5, `incremental patches < 5ms (p=${bIncPerson.ms.toFixed(3)}ms, pol=${bIncPolicy.ms.toFixed(3)}ms, v=${bIncVouch.ms.toFixed(3)}ms)`);

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
