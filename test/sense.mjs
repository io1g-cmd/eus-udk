// node test/sense.mjs — core/sense.js tests: trust flow conservation, loops, faded,
// 200 random graphs hop/path vs brute force, incremental = rebuild, read/walk/test,
// hostile inputs, and 100k/1M + 10k-voice benchmarks.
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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/key.js", "core/rule.js", "core/bond.js", "core/matter.js", "core/relation.js", "core/sense.js", "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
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
  if (!k._svc || !k._svc.has("sense")) throw new Error("sense service not mounted by kernel");
  return k;
}

function makeRng(seed) {
  let r = seed >>> 0;
  return () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
}

/** Brute-force shortest-path BFS up to 5 hops (blocking faded relays). */
function bruteBfs(N, directList, adj, fadedSet) {
  const hop = new Int8Array(N).fill(-1);
  const q = [];
  for (const d of directList) {
    hop[d] = 1;
    if (!fadedSet.has(d)) q.push(d);
  }
  let head = 0;
  while (head < q.length) {
    const u = q[head++];
    if (hop[u] >= 5) continue;
    for (const v of (adj[u] || [])) {
      if (hop[v] === -1) {
        hop[v] = hop[u] + 1;
        if (!fadedSet.has(v)) q.push(v);
      }
    }
  }
  return hop;
}

async function testStep1() {
  // 1a. Conservation with 10,000 invented identities introduced by one person
  const k1 = await bootNode("sense-sybil");
  const alice = pubOf(1), bob = pubOf(2);
  const puppets = Array.from({ length: 10000 }, (_, i) => pubOf(100 + i));
  const contacts = [
    { pub: alice, tid: "alice@x", tags: ["friend"] },
    { pub: bob, tid: "bob@x", tags: ["friend"] },
  ];
  const bonds = [
    { pub: alice, tid: "alice@x", n: 40, state: "live" },
    { pub: bob, tid: "bob@x", n: 40, state: "live" },
  ];
  // Bob introduces 10,000 puppets AND puppets vouch in a loop among themselves!
  const vouches = [{ src: bob, targets: puppets }];
  for (let i = 0; i < 100; i++) {
    vouches.push({ src: puppets[i], targets: [puppets[(i + 1) % 100], puppets[(i + 2) % 100]] });
  }
  await LT.Sense.loadBulk(k1, { contacts, bonds, vouches });
  const s1 = LT.Sense._state(k1);
  const wAlice = s1.weight[s1.pubToId.get(alice)];
  const wBob = s1.weight[s1.pubToId.get(bob)];
  let wPuppets = 0;
  for (const p of puppets) wPuppets += s1.weight[s1.pubToId.get(p)];
  ok(Math.abs(wAlice - 0.5) < 1e-9, `alice holds 0.5 (got ${wAlice})`);
  ok(Math.abs(wBob - 0.25) < 1e-9, `bob holds 0.25 (got ${wBob})`);
  ok(wPuppets <= 0.25 + 1e-9 && wPuppets > 0.24, `10k puppets conserved <= 0.25 what bob passed (got ${wPuppets.toFixed(6)})`);
  ok(wAlice > wPuppets, `1 alice (${wAlice.toFixed(3)}) outweighs 10,000 puppets (${wPuppets.toFixed(3)})`);

  // 1b. Loops: A <-> B <-> C cycle must strictly conserve total weight <= 1.0
  const kLoop = await bootNode("sense-loop");
  const a = pubOf(10), b = pubOf(11), c = pubOf(12);
  await LT.Sense.loadBulk(kLoop, {
    contacts: [{ pub: a, tid: "a@x", tags: ["friend"] }],
    vouches: [
      { src: a, targets: [b, a] },
      { src: b, targets: [c, a] },
      { src: c, targets: [a, b] },
    ],
  });
  const sL = LT.Sense._state(kLoop);
  const sumLoop = sL.weight[sL.pubToId.get(a)] + sL.weight[sL.pubToId.get(b)] + sL.weight[sL.pubToId.get(c)];
  ok(sumLoop > 0.99 && sumLoop <= 1.0 + 1e-9, `loop strictly conserved <= 1 (sum=${sumLoop.toFixed(6)})`);

  // 1c. Faded person passes nothing (both hop 1 and hop 2)
  const kFade = await bootNode("sense-fade");
  const f1 = pubOf(20), f2 = pubOf(21), live1 = pubOf(22), behindF1 = pubOf(23), behindF2 = pubOf(24);
  await LT.Sense.loadBulk(kFade, {
    contacts: [
      { pub: f1, tid: "f1@x", tags: ["friend"] },
      { pub: live1, tid: "live1@x", tags: ["friend"] },
    ],
    bonds: [
      { pub: f1, tid: "f1@x", n: 80, state: "faded" },
      { pub: live1, tid: "live1@x", n: 40, state: "live" },
    ],
    faded: [f2],
    vouches: [
      { src: f1, targets: [behindF1] },
      { src: live1, targets: [f2] },
      { src: f2, targets: [behindF2] },
    ],
  });
  const sF = LT.Sense._state(kFade);
  const idBF1 = sF.pubToId.get(behindF1), idBF2 = sF.pubToId.get(behindF2);
  ok(sF.weight[idBF1] === 0 && sF.hop[idBF1] === -1, "faded direct person passes nothing");
  ok(sF.weight[idBF2] === 0 && sF.hop[idBF2] === -1, "faded hop-2 person passes nothing");

  // 1d. 200 random graphs: hop & parent path vs brute-force BFS
  const kRnd = await bootNode("sense-rnd");
  const rnd = makeRng(424242);
  let graphErrs = 0;
  for (let g = 0; g < 200; g++) {
    const N = 12 + Math.floor(rnd() * 25);
    const pubs = Array.from({ length: N }, (_, i) => pubOf(50000 + g * 100 + i));
    const nDirect = 1 + Math.floor(rnd() * Math.min(4, N));
    const contacts = [];
    const directIdx = [];
    for (let i = 0; i < nDirect; i++) {
      directIdx.push(i);
      contacts.push({ pub: pubs[i], tid: `u${i}@x`, tags: ["friend"] });
    }
    const fadedIdx = new Set();
    const fadedPubs = [];
    for (let i = 0; i < N; i++) {
      if (rnd() < 0.12) { fadedIdx.add(i); fadedPubs.push(pubs[i]); }
    }
    const adj = Array.from({ length: N }, () => []);
    const vouches = [];
    for (let i = 0; i < N; i++) {
      const deg = Math.floor(rnd() * 5);
      const targets = new Set();
      for (let e = 0; e < deg; e++) {
        const t = Math.floor(rnd() * N);
        if (t !== i) targets.add(t);
      }
      if (targets.size) {
        adj[i] = [...targets];
        vouches.push({ src: pubs[i], targets: adj[i].map((t) => pubs[t]) });
      }
    }
    await LT.Sense.loadBulk(kRnd, { contacts, faded: fadedPubs, vouches });
    const sr = LT.Sense._state(kRnd);
    const truthHop = bruteBfs(N, directIdx, adj, fadedIdx);
    let nonMeSum = 0;
    for (let i = 0; i < N; i++) {
      const id = sr.pubToId.get(pubs[i]);
      const gotH = id !== undefined ? sr.hop[id] : -1;
      if (gotH !== truthHop[i]) { graphErrs++; break; }
      if (id !== undefined) nonMeSum += sr.weight[id];
      if (gotH >= 1) {
        // Verify parent chain has exact length gotH and valid edges
        let cur = id, steps = 0;
        while (cur >= 0 && sr.hop[cur] > 1) {
          const par = sr.parent[cur];
          if (par < 0 || sr.hop[par] !== sr.hop[cur] - 1) { graphErrs++; break; }
          const parOut = sr.vouchOut[par];
          if (!parOut || !parOut.includes(cur)) { graphErrs++; break; }
          cur = par;
          steps++;
        }
        if (steps !== gotH - 1 || sr.hop[cur] !== 1) { graphErrs++; break; }
      }
    }
    if (nonMeSum > 1.0 + 1e-8) { graphErrs++; }
  }
  ok(graphErrs === 0, `200 random graphs match brute-force BFS hop/path & conserve weight (errs=${graphErrs})`);

  // 1e. Incremental patch == Full rebuild
  const kInc = await bootNode("sense-inc");
  const kReb = await bootNode("sense-reb");
  const p = Array.from({ length: 10 }, (_, i) => pubOf(9000 + i));
  const baseData = {
    contacts: [{ pub: p[0], tid: "p0@x", tags: ["friend"] }, { pub: p[1], tid: "p1@x", tags: ["work"] }],
    bonds: [{ pub: p[0], tid: "p0@x", n: 30, state: "live" }],
    vouches: [{ src: p[0], targets: [p[2], p[3]] }, { src: p[2], targets: [p[4]] }],
  };
  await LT.Sense.loadBulk(kInc, baseData);
  const sInc = LT.Sense._state(kInc);
  LT.Sense.patchPerson(sInc, p[5], "p5@x", ["family"], null);
  LT.Sense.patchBond(sInc, { pub: p[1], tid: "p1@x", n: 60, state: "live" });
  LT.Sense.patchVouch(sInc, p[1], [p[3], p[6]]);
  LT.Sense.patchVouch(sInc, p[0], [p[2], p[7]]);
  await LT.Sense.computeFlow(sInc);

  await LT.Sense.loadBulk(kReb, {
    contacts: [...baseData.contacts, { pub: p[5], tid: "p5@x", tags: ["family"] }],
    bonds: [...baseData.bonds, { pub: p[1], tid: "p1@x", n: 60, state: "live" }],
    vouches: [{ src: p[0], targets: [p[2], p[7]] }, { src: p[2], targets: [p[4]] }, { src: p[1], targets: [p[3], p[6]] }],
  });
  const sReb = LT.Sense._state(kReb);
  let incDiff = 0;
  for (const pub of p) {
    const i1 = sInc.pubToId.get(pub), i2 = sReb.pubToId.get(pub);
    const w1 = i1 !== undefined ? sInc.weight[i1] : 0, w2 = i2 !== undefined ? sReb.weight[i2] : 0;
    const h1 = i1 !== undefined ? sInc.hop[i1] : -1, h2 = i2 !== undefined ? sReb.hop[i2] : -1;
    if (Math.abs(w1 - w2) > 1e-12 || h1 !== h2) incDiff++;
  }
  ok(incDiff === 0, `incremental patch == full rebuild (diffs=${incDiff})`);

  // 1f. Scale benchmark: 100k people / 1M vouch edges < 2 s
  const kScale = await bootNode("sense-scale");
  const N_PEOPLE = 100_000, N_SRC = 50_000, DEG = 20;
  const scContacts = new Array(N_PEOPLE);
  for (let i = 0; i < N_PEOPLE; i++) {
    scContacts[i] = { pub: pubOf(i), tid: `u${i}@x`, tags: i < 200 ? ["friend"] : [], via: i < 200 ? "" : pubOf(i % 200) };
  }
  const scBonds = Array.from({ length: 50 }, (_, i) => ({ pub: pubOf(i), tid: `u${i}@x`, n: 10 + i, state: "live" }));
  const scVouches = new Array(N_SRC);
  for (let i = 0; i < N_SRC; i++) {
    const arr = new Int32Array(DEG);
    for (let j = 0; j < DEG; j++) arr[j] = (i * 13 + j * 97 + 1) % N_PEOPLE;
    scVouches[i] = { srcId: i, targets: arr };
  }
  const t0 = performance.now();
  const stats = await LT.Sense.loadBulk(kScale, { contacts: scContacts, bonds: scBonds, vouches: scVouches });
  const loadFlowMs = performance.now() - t0;
  const tFlow0 = performance.now();
  await LT.Sense.computeFlow(LT.Sense._state(kScale));
  const flowOnlyMs = performance.now() - tFlow0;
  console.log("# STEP 1 SCALE (100k people, 1M vouches):", JSON.stringify({
    loadAndFlowMs: Number(loadFlowMs.toFixed(1)),
    flowOnlyMs: Number(flowOnlyMs.toFixed(1)),
    slices: stats.slices,
    maxSliceMs: Number(stats.maxSliceMs.toFixed(1)),
  }));
  ok(loadFlowMs < 2000, `100k/1M load+flow < 2000ms (${loadFlowMs.toFixed(1)}ms)`);
  ok(flowOnlyMs < 2000, `100k/1M flow-only < 2000ms (${flowOnlyMs.toFixed(1)}ms)`);
}

async function testStep2() {
  // 2a. 10,000 invented identities win by count (n) but NOT by trust share!
  const k = await bootNode("sense-read");
  const now = Date.now(), OLD = now - 90 * 86400000, NEW = now - 5 * 86400000;
  const alice = pubOf(1), bob = pubOf(2), carol = pubOf(3), dave = pubOf(4), stranger = pubOf(999999);
  const puppets = Array.from({ length: 10000 }, (_, i) => pubOf(100 + i));
  await LT.Sense.loadBulk(k, {
    contacts: [
      { pub: alice, tid: "alice@x", tags: ["friend"], firstTs: OLD },
      { pub: bob, tid: "bob@x", tags: ["work"], firstTs: OLD },
    ],
    bonds: [
      { pub: alice, tid: "alice@x", n: 40, state: "live", first: Math.floor(OLD / 86400000) },
      { pub: bob, tid: "bob@x", n: 40, state: "live", first: Math.floor(OLD / 86400000) },
    ],
    vouches: [
      { src: alice, targets: [carol] },
      { src: carol, targets: [dave] },
      { src: bob, targets: puppets },
    ],
  });
  const voices = [
    { pub: alice, act: "yes", ts: OLD },
    { pub: carol, act: "yes", ts: OLD },
    { pub: stranger, act: "no", ts: NEW },
    ...puppets.map((p) => ({ pub: p, act: "no", ts: NEW })),
  ];
  // Warm call + 10k voices benchmark
  const r0 = await k.call("sense.read", {
    voices,
    acts: [{ id: "yes", label: "For" }, { id: "no", label: "Against" }],
    from: { pub: dave, name: "Dave" },
  });
  const t0 = performance.now();
  const r = await k.call("sense.read", {
    voices,
    acts: [{ id: "yes", label: "For" }, { id: "no", label: "Against" }],
    from: { pub: dave, name: "Dave" },
  });
  const read10kMs = performance.now() - t0;
  console.log("# STEP 2 BENCH (10k voices warm):", JSON.stringify({ read10kMs: Number(read10kMs.toFixed(2)) }));

  const aYes = r.acts.find((x) => x.id === "yes");
  const aNo = r.acts.find((x) => x.id === "no");
  ok(r.of === 10003 && r.reached === 10002, `of=10003 reached=10002 (got of=${r.of} reached=${r.reached})`);
  ok(aNo.n === 10001 && aYes.n === 2, "puppets + stranger win by count (10001 vs 2)");
  ok(aYes.share >= 59.9 && aNo.share <= 40.1 && Math.abs(aYes.share + aNo.share - 100) < 1e-6,
    `alice+carol win by trust share (yes=${aYes.share.toFixed(1)}% vs no=${aNo.share.toFixed(1)}%)`);
  ok(r.rings.some((x) => x.hop === -1 && x.n === 1 && x.share === 0), "hop -1 counts in n with share 0");
  ok(r.one && r.one.pub === alice && r.one.share >= 59.9, `one is alice (got ${r.one && r.one.name} ${r.one && r.one.share.toFixed(1)}%)`);
  ok(r.asker && r.asker.hop === 3 && r.asker.path.length === 3 && r.asker.path[0].pub === alice && r.asker.path[2].pub === dave,
    `asker path = [alice, carol, dave] (hop=${r.asker && r.asker.hop}, len=${r.asker && r.asker.path.length})`);
  // Near: carol vouches for dave (asker), so carol is directly linked with dave!
  const nearYes = r.near.find((x) => x.act === "yes");
  ok(nearYes && nearYes.n === 1 && nearYes.of === 2, `near detects carol->dave link (${nearYes && nearYes.n}/${nearYes && nearYes.of})`);
  // Fresh: alice & carol saw OLD (>40d? wait: carol wasn't in contacts with firstTs, voice.ts=OLD -> not fresh!), puppets ts=NEW -> fresh!
  const freshYes = r.fresh.find((x) => x.act === "yes");
  const freshNo = r.fresh.find((x) => x.act === "no");
  ok(freshYes.n === 0 && freshNo.n === 10001, `fresh distinguishes <40d (yes=${freshYes.n}, no=${freshNo.n})`);
  ok(r.by.length >= 2 && r.by.length <= 12 && Math.abs(r.by.reduce((s, g) => s + g.share, 0) - 100) < 1e-6, "by shares sum to 100");
  ok(read10kMs < 50, `10k voices warm < 50ms (${read10kMs.toFixed(2)}ms)`);

  // 2b. Real matter.answers({path}), past, known, and pile sampled:true
  const km = await bootNode("sense-matter");
  const friendId = await LT.deriveIdentity(["fr1", "a", "b"], "fr1@x");
  await km.trust.setPeer(friendId.traceid, friendId.pubHex, ["friend"], { laws: false });
  const m1 = await km.call("matter.raise", {
    body: { kind: "test.vote", text: "Vote 1", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] },
    at: ["topic", "t1"],
  });
  const m2 = await km.call("matter.raise", {
    body: { kind: "test.vote", text: "Vote 2", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] },
    at: ["topic", "t1"],
  });
  await km.call("matter.answer", { paths: [m1.path], act: "yes" });
  // Friend answers m1 (other matter of same kind -> shows in known for m2!) and m2 (shows in voices of m2!)
  const fAns1 = await km.blobs.putJSON({ act: "yes", args: {}, note: "", ts: Date.now() });
  await km.ledger.claim(friendId, [...m1.path, ".r", friendId.pubHex], fAns1);
  const fAns2 = await km.blobs.putJSON({ act: "no", args: {}, note: "", ts: Date.now() });
  await km.ledger.claim(friendId, [...m2.path, ".r", friendId.pubHex], fAns2);
  await new Promise((r2) => setTimeout(r2, 40));

  const rm2 = await km.call("sense.read", { path: m2.path });
  ok(rm2.of === 1 && rm2.reached === 1 && rm2.acts.find((x) => x.id === "no").share === 100,
    `real matter.answers({path}) read works (of=${rm2.of}, reached=${rm2.reached})`);
  ok(rm2.past.n === 1 && rm2.past.acts.yes === 1 && rm2.past.last.length === 1, "past counts my own answers to this kind");
  ok(rm2.known.n === 1 && rm2.known.acts.yes === 1, "known counts my circle's answers to other matters of this kind");
  ok(rm2.asker && rm2.asker.pub === km.id.pubHex && rm2.asker.hop === 0 && rm2.asker.asked >= 2, "asker tracks asked/hop=0 for me");

  // 2c. Pile sampling (> 200 matters -> sampled: true)
  const kPile = await bootNode("sense-pile");
  const M = LT.Matter._state(kPile);
  const samplePub = pubOf(777);
  await kPile.trust.setPeer("sp@x", samplePub, ["friend"], { laws: false });
  for (let i = 0; i < 205; i++) {
    const id = "m" + String(i).padStart(4, "0");
    M.ix.add({
      at: ["topic", "bulk"], id, kind: "bulk.ask", actSig: "yes,no", group: "",
      fromPub: kPile.id.pubHex, ts: Date.now() + i, due: 0, weight: 0, state: 0,
      body: { kind: "bulk.ask", text: "Bulk", acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] },
    });
    const mk = ["topic", "bulk", ".ask", id].join("\n");
    if (i === 204) M.answersByMatter.set(mk, new Map([[samplePub, { path: ["topic", "bulk", ".ask", id], pub: samplePub, act: "yes", ts: Date.now() }]]));
  }
  const mv = await kPile.call("matter.view", { at: ["topic", "bulk"] });
  const pileKey = mv.piles[0] && mv.piles[0].key;
  const rp = await kPile.call("sense.read", { pile: pileKey });
  ok(rp.sampled === true && rp.of === 1 && rp.reached === 1, `pile > 200 sets sampled:true (sampled=${rp.sampled}, of=${rp.of})`);
}

async function testStep3() {
  const k = await bootNode("sense-walk");
  const p = Array.from({ length: 16 }, (_, i) => pubOf(3000 + i));
  const strangers = Array.from({ length: 50 }, (_, i) => pubOf(4000 + i));
  // Chain: Me -> p0 (friend) -> p1 -> p2 -> p3 -> p4 (5 hops!)
  // Plus 10 direct people in circle "work" to trigger overflow m: group!
  const contacts = [
    { pub: p[0], tid: "p0@x", tags: ["friend"] },
    ...p.slice(5, 15).map((pub, idx) => ({ pub, tid: `w${idx}@x`, tags: ["work"] })),
  ];
  const vouches = [
    { src: p[0], targets: [p[1]] },
    { src: p[1], targets: [p[2]] },
    { src: p[2], targets: [p[3]] },
    { src: p[3], targets: [p[4]] },
  ];
  await LT.Sense.loadBulk(k, { contacts, vouches });
  const voices = [
    { pub: p[0], act: "yes", ts: 10 },
    { pub: p[1], act: "yes", ts: 11 },
    { pub: p[2], act: "no", ts: 12 },
    { pub: p[3], act: "yes", ts: 13 },
    { pub: p[4], act: "no", ts: 14 },
    ...p.slice(5, 15).map((pub, i) => ({ pub, act: i % 2 ? "yes" : "no", ts: 20 + i })),
    ...strangers.map((pub, i) => ({ pub, act: "no", ts: 100 + i })),
  ];

  // Level 0 circle lens: c:friend, c:work, and x:unreached (hop -1)
  const w0 = await k.call("sense.walk", { voices, at: [], lens: "circle", limit: 40 });
  ok(w0.total === voices.length && Math.abs(w0.share - 100) < 1e-6, `walk L0 total=${w0.total} share=${w0.share.toFixed(1)}`);
  ok(w0.nodes.some((n) => n.id === "c:friend" && n.kind === "group"), "walk L0 has c:friend");
  ok(w0.nodes.some((n) => n.id === "x:unreached" && n.hop === -1 && n.n === 50 && n.share === 0), "walk L0 has unreached group with hop -1");

  // Unlimited multi-hop drill-down: c:friend -> v:p0 -> v:p1 -> v:p2 -> v:p3 -> person p4!
  const w1 = await k.call("sense.walk", { voices, at: ["c:friend"], lens: "circle" });
  ok(w1.nodes.some((n) => n.id === "v:" + p[0] && n.kind === "group"), "walk L1 c:friend -> v:p0");
  const w2 = await k.call("sense.walk", { voices, at: ["c:friend", "v:" + p[0]], lens: "circle" });
  ok(w2.nodes.some((n) => n.kind === "person" && n.pub === p[0]) && w2.nodes.some((n) => n.id === "v:" + p[1] && n.kind === "group"),
    "walk L2 shows p0 face + v:p1 group");
  const w4 = await k.call("sense.walk", { voices, at: ["c:friend", "v:" + p[0], "v:" + p[1], "v:" + p[2]], lens: "circle" });
  ok(w4.nodes.some((n) => n.id === "v:" + p[3] && n.kind === "group"), "walk L4 drills to v:p3");
  const w5 = await k.call("sense.walk", { voices, at: ["c:friend", "v:" + p[0], "v:" + p[1], "v:" + p[2], "v:" + p[3]], lens: "circle" });
  const leaf4 = w5.nodes.find((n) => n.kind === "person" && n.pub === p[4]);
  ok(leaf4 && leaf4.hop === 5 && leaf4.path.length === 5 && leaf4.path[0].pub === p[0] && leaf4.path[4].pub === p[4],
    "walk L5 reaches hop-5 face p4 with full path");

  // Level 0 via lens + m: overflow drill-down (11 direct introducers > 8 -> m:7)
  const wVia = await k.call("sense.walk", { voices, at: [], lens: "via", limit: 40 });
  const moreNode = wVia.nodes.find((n) => n.id.startsWith("m:"));
  ok(!!moreNode, "via lens with >8 introducers creates overflow m: group");
  const wMore = await k.call("sense.walk", { voices, at: [moreNode.id], lens: "via", limit: 40 });
  ok(wMore.nodes.length >= 4 && wMore.total === moreNode.n, `via m: overflow drills cleanly (${wMore.nodes.length} groups)`);

  // Unreached pagination
  const wUn1 = await k.call("sense.walk", { voices, at: ["x:unreached"], limit: 20 });
  ok(wUn1.total === 50 && wUn1.share === 0 && wUn1.nodes.length === 20 && wUn1.next === "20" && wUn1.nodes.every((x) => x.kind === "person" && x.hop === -1),
    "unreached group paginates faces cleanly");
  const wUn2 = await k.call("sense.walk", { voices, at: ["x:unreached"], limit: 20, after: wUn1.next });
  ok(wUn2.nodes.length === 20 && wUn2.next === "40", "unreached page 2 works");

  // Filters: act & q
  const wAct = await k.call("sense.walk", { voices, at: [], lens: "circle", act: "yes" });
  ok(wAct.total === 8, `act filter keeps only 'yes' voices (got ${wAct.total})`);
  const wQ = await k.call("sense.walk", { voices, at: [], q: "w3" });
  ok(wQ.total === 1 && wQ.nodes[0].pub === p[8], "q filter finds matching person");
}

async function testStep4() {
  const k = await bootNode("sense-test");
  const a = pubOf(6000), b = pubOf(6001), c = pubOf(6002), stranger = pubOf(6999);
  await LT.Sense.loadBulk(k, {
    contacts: [{ pub: a, tid: "a@x", tags: ["friend"] }],
    vouches: [{ src: a, targets: [b] }, { src: b, targets: [c] }],
  });
  const matter = {
    from: { pub: c, name: "C" },
    acts: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
    voices: [
      { pub: a, act: "yes", ts: 10 },
      { pub: b, act: "no", ts: 11 }, // b vouches for c (asker) -> near!
    ],
  };

  // ~hop
  ok((await LT.Sense.test(k, ["~hop", "<=", 3], matter)) === true, "~hop <= 3 true for hop-3 asker");
  ok((await LT.Sense.test(k, ["~hop", "<=", 2], matter)) === false, "~hop <= 2 false for hop-3 asker");
  ok((await LT.Sense.test(k, ["~hop", "<=", 5], { from: stranger })) === false, "~hop <= 5 false for unreached stranger (never treats -1 <= 5 as true!)");
  ok((await LT.Sense.test(k, ["~hop", "<=", 2], {})) === null, "~hop null when asker missing");

  // ~share:<act>
  ok((await LT.Sense.test(k, ["~share:yes", ">=", 50], matter)) === true, "~share:yes >= 50 true");
  ok((await LT.Sense.test(k, ["~share:no", ">=", 60], matter)) === false, "~share:no >= 60 false");
  ok((await LT.Sense.test(k, ["~share:yes", ">=", 50], { voices: [{ pub: stranger, act: "yes", ts: 1 }] })) === null,
    "~share null when reached === 0");

  // ~near:<act> (b vouches for c -> 100% of 'no' voices are near c; 0% of 'yes' voices are near c)
  ok((await LT.Sense.test(k, ["~near:yes", "<=", 10], matter)) === true, "~near:yes <= 10 true (0%)");
  ok((await LT.Sense.test(k, ["~near:no", "<=", 50], matter)) === false, "~near:no <= 50 false (100%)");
  ok((await LT.Sense.test(k, ["~near:yes", "<=", 10], { voices: matter.voices })) === null, "~near null when asker missing");

  // ~reached
  ok((await LT.Sense.test(k, ["~reached", ">=", 2], matter)) === true, "~reached >= 2 true");
  ok((await LT.Sense.test(k, ["~reached", ">=", 3], matter)) === false, "~reached >= 3 false");

  // ~like without LT.Like -> null; forget/model safe when absent
  const prevLike = LT.Like;
  delete LT.Like;
  ok((await LT.Sense.test(k, ["~like", ">=", 0.7, "yes"], matter)) === null, "~like null when LT.Like absent");
  ok((await k.call("sense.model")) === null, "sense.model returns null when LT.Like absent");
  ok((await k.call("sense.forget", { kind: "x" })).ok === true, "sense.forget safe when LT.Like absent");

  // ~like with mock LT.Like
  let forgotSel = null;
  LT.Like = {
    async predict(_k, { matter: m }) {
      return m && m.empty ? null : { n: 20, acts: [{ id: "yes", p: 0.85 }, { id: "no", p: 0.15 }], hit: { ok: 18, of: 20 }, why: [] };
    },
    async forget(_k, sel) { forgotSel = sel; return { ok: true, dropped: 5 }; },
    async info() { return { n: 20, kinds: 2 }; },
  };
  ok((await LT.Sense.test(k, ["~like", ">=", 0.8, "yes"], matter)) === true, "~like >= 0.8 yes true (0.85)");
  ok((await LT.Sense.test(k, ["~like", ">=", 0.9, "yes"], matter)) === false, "~like >= 0.9 yes false (0.85)");
  ok((await LT.Sense.test(k, ["~like", ">=", 0.5, "yes"], { empty: true })) === null, "~like null when predict returns null");
  const rWithLike = await k.call("sense.read", { voices: matter.voices, acts: matter.acts, from: matter.from });
  ok(rWithLike.like && rWithLike.like.n === 20, "sense.read includes LT.Like.predict result");
  const mod = await k.call("sense.model");
  ok(mod && mod.n === 20 && mod.kinds === 2, "sense.model forwards to LT.Like.info");
  const fg = await k.call("sense.forget", { kind: "test.vote" });
  ok(fg && fg.dropped === 5 && forgotSel && forgotSel.kind === "test.vote", "sense.forget forwards to LT.Like.forget");
  if (prevLike) LT.Like = prevLike; else delete LT.Like;

  // Hostile inputs: never throw, return valid shapes / null
  for (const bad of [null, undefined, 42, "str", [], { voices: [null, 1, { pub: "short", act: "x" }, { pub: a, act: "" }, { pub: a, act: "yes", ts: NaN }] }, { path: null, pile: "" }]) {
    const rr = await k.call("sense.read", bad);
    ok(rr && typeof rr.of === "number" && Array.isArray(rr.acts) && Array.isArray(rr.rings), `hostile sense.read handled (${typeof bad})`);
    const ww = await k.call("sense.walk", Object.assign({ at: ["c:nope", "v:bad", "m:NaN", null] }, bad && typeof bad === "object" && !Array.isArray(bad) ? bad : {}));
    ok(ww && typeof ww.total === "number" && Array.isArray(ww.nodes), `hostile sense.walk handled (${typeof bad})`);
    const tt = await LT.Sense.test(k, bad, bad);
    ok(tt === null, `hostile LT.Sense.test returns null (${typeof bad})`);
  }
}

async function main() {
  await testStep1();
  await testStep2();
  await testStep3();
  await testStep4();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
