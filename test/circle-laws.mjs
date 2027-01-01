// node test/circle-laws.mjs — Per-path circle laws under contact/<me>/tag/p/<encPath>:
// two offline devices, same-path deterministic LWW, deletion surviving older base,
// fail-safe old reader (base never wider than set), friend readability matching base (x still cut),
// single ledger.each reading pass feeding BOTH p and x, and 10,000 paths scale benchmark.
import { readFileSync } from "fs";
import { performance } from "perf_hooks";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
globalThis.localStorage = {
  _d: new Map(),
  getItem(k) { return this._d.has(k) ? this._d.get(k) : null; },
  setItem(k, v) { this._d.set(k, String(v)); },
  removeItem(k) { this._d.delete(k); },
};

const CORE_FILES = [
  "sys/seed.js", "linetree.js", "sys/paths.js", "sys/theme.js", "sys/lang.js",
  "core/util.js", "core/ed25519.js", "core/identity.js",
  "core/store.js", "core/local.js", "core/ledger.js", "core/audit.js", "core/trust.js",
  "core/carry.js", "core/seal.js", "core/pathdb.js", "core/node.js", "core/wire.js", "core/boot.js",
  "core/vault.js", "core/restore.js", "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js",
  "core/gate.js", "core/sandbox.js", "core/mi.js", "core/topic.js", "core/activity.js", "core/pkg.js",
  "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/devices.js",
  "core/mapkit.js", "core/place.js", "core/relation.js", "core/social.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok", n); } else { fail++; console.error("FAIL:", n); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(name, ansOpt) {
  const id = await LT.deriveIdentity(ansOpt || [name, name + "2", name + "3"], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  return k;
}

async function syncTagTree(from, to) {
  const rootPath = from.trust.policyPath();
  const list = [];
  await from.ledger.each(rootPath, (c) => list.push(c));
  for (const c of list) {
    if (c.hash) { const b = await from.blobs.get(c.hash); if (b) await to.blobs.put(b); }
    await to.ledger.merge(c);
  }
  to.trust.invalidatePolicy();
}

// 1. Two offline devices editing DIFFERENT paths both survive; SAME path latest wins deterministically!
{
  const ans = ["cl-a", "cl-b", "Cl#9"];
  const d1 = await boot("cl-dev", ans);
  const d2 = await boot("cl-dev", ans);

  // Offline edits on DIFFERENT paths
  await d1.trust.setPathTags(["store", "alpha"], ["E:300:D:O:friend"]);
  await d2.trust.setPathTags(["store", "beta"], ["E:600:L:O:friend"]);

  // Offline edits on the SAME path (d2 later ts -> d2 wins deterministically in both merge orders!)
  await d1.trust.setPathTags(["store", "shared"], ["E:120:D:O:friend"]);
  await sleep(15);
  await d2.trust.setPathTags(["store", "shared"], ["E:900:L:O:friend"]);

  await syncTagTree(d1, d2);
  await syncTagTree(d2, d1);

  const doc1 = await d1.trust.readPolicyDoc();
  const doc2 = await d2.trust.readPolicyDoc();
  ok(doc1["store\nalpha"]?.[0] === "E:300:D:O:friend" && doc1["store\nbeta"]?.[0] === "E:600:L:O:friend"
    && doc2["store\nalpha"]?.[0] === "E:300:D:O:friend" && doc2["store\nbeta"]?.[0] === "E:600:L:O:friend",
    "two offline devices editing different paths BOTH survive sync on both devices");
  ok(doc1["store\nshared"]?.[0] === "E:900:L:O:friend" && doc2["store\nshared"]?.[0] === "E:900:L:O:friend",
    "two offline devices editing the same path converge deterministically to latest");
}

// 2. Removing a law survives merging with an older base that still has it!
{
  const ans = ["cl-del-a", "cl-del-b", "ClDel#9"];
  const d1 = await boot("cl-del", ans);
  const d2 = await boot("cl-del", ans);
  // Seed older base on BOTH devices containing "store\nnotes"
  const oldBaseTs = Date.now() - 5000;
  const oldBase = Object.assign({}, await d1.db.resolveJSON(d1.trust.policyPath()), { "store\nnotes": ["E:300:D:O:friend"] });
  const oldHash = await d1.blobs.putJSON(oldBase);
  const oldClaim = await d1.ledger.claim(d1.id, d1.trust.policyPath(), oldHash, "", oldBaseTs);
  await d2.blobs.put(await d1.blobs.get(oldHash));
  await d2.ledger.merge(Object.assign({ path: d1.trust.policyPath().join("\n") }, oldClaim));
  d1.trust.invalidatePolicy(); d2.trust.invalidatePolicy();

  // d1 removes "store\nnotes" -> writes tombstone {d:1} to tag/p/store%0Anotes
  await d1.trust.clearPathTags(["store", "notes"]);
  // Sync ONLY tag/p/* to d2 (so d2 STILL holds the older base containing "store\nnotes"!)
  const pRoot = d1.trust.pRoot();
  const pList = [];
  await d1.ledger.each(pRoot, (c) => pList.push(c));
  for (const c of pList) {
    if (c.hash) { const b = await d1.blobs.get(c.hash); if (b) await d2.blobs.put(b); }
    await d2.ledger.merge(c);
  }
  d2.trust.invalidatePolicy();
  const doc2 = await d2.trust.readPolicyDoc();
  ok(!Object.prototype.hasOwnProperty.call(doc2, "store\nnotes"),
    "removing a law (tombstone in tag/p) survives merge with an older base that still has it");
}

// 3. Old reader (reads ONLY base contact/<me>/tag): fail-safe (NEVER wider than set) + readability parity!
{
  const k = await boot("cl-old");
  const fr = await boot("cl-old-fr");
  const stranger = await boot("cl-old-st");
  await k.call("people.link", [fr.id.traceid, fr.id.pubHex, "friend"]);

  // Widening a brand-new path -> base is NOT widened (old reader sees nothing/narrower, NEVER wider!)
  await k.trust.setPathTags(["store", "newpub"], ["E:60:D:O:friend"]);
  const baseAfterWiden = await k.db.resolveJSON(k.trust.policyPath());
  ok(!baseAfterWiden["store\nnewpub"] && (await k.trust.readPolicyDoc())["store\nnewpub"]?.[0] === "E:60:D:O:friend",
    "old reader: widening a new path stays in tag/p only (base never wider than set)");

  // Cutting an existing base path ("store") -> base ALSO shrinks to [] so old reader fails safe (NEVER wider!)
  ok(Array.isArray(baseAfterWiden.store) && baseAfterWiden.store.length > 0, "base initially has store law");
  await k.trust.setPathTags(["store"], []);
  const baseAfterCut = await k.db.resolveJSON(k.trust.policyPath());
  ok(Array.isArray(baseAfterCut.store) && baseAfterCut.store.length === 0,
    "old reader: cutting a path in base shrinks base to [] (fail-safe: old reader never sees wider law)");

  // Friend readability: friend can read tag/p/* (exact same as base), stranger cannot, tag/x/* cut for BOTH!
  const pLeaf = k.trust.pPath("store\nnewpub");
  const xLeaf = k.trust.exPath("hub\nworldtalk", fr.id.pubHex);
  const frBase = await k.trust.accessAt(k.trust.policyPath(), fr.id.pubHex, { dir: "sup", jobRoot: "contact" });
  const frP = await k.trust.accessAt(pLeaf, fr.id.pubHex, { dir: "sup", jobRoot: "contact" });
  const stP = await k.trust.accessAt(pLeaf, stranger.id.pubHex, { dir: "sup", jobRoot: "contact" });
  const frX = await k.trust.accessAt(xLeaf, fr.id.pubHex, { dir: "sup", jobRoot: "contact" });
  ok(frBase.ok && frP.ok && !stP.ok && !frX.ok,
    "readability: tag/p matches base (friend yes, stranger no) while tag/x stays cut for everyone");
}

// 4. ONE reading pass feeds BOTH x and p!
{
  const k = await boot("cl-pass");
  const bobPub = "b".repeat(64);
  await k.trust.setPathTags(["store", "one"], ["E:60:D:O:friend"]);
  await k.trust.setPersonLaw(["hub", "worldtalk"], bobPub, "X:0:D:O");
  k.trust.invalidatePolicy();

  let eachCalls = 0;
  const origEach = k.ledger.each.bind(k.ledger);
  k.ledger.each = async (...a) => { eachCalls++; return origEach(...a); };
  await k.trust._localTrustIndex();
  k.ledger.each = origEach;

  const hasP = !!(await k.trust.pathTagsFor(["store", "one"]))?.tags?.length;
  const hasX = k.trust.isCutSync("hub\nworldtalk", bobPub);
  ok(eachCalls === 1 && hasP && hasX,
    `ONE ledger.each reading pass feeds BOTH p and x (eachCalls=${eachCalls})`);
}

// 5. 10,000 paths scale benchmark!
{
  const k = await boot("cl-10k");
  const N = 10000;
  const pRoot = k.trust.pRoot();
  const sharedBlob = await k.blobs.putJSON({ t: ["E:3600:L:O:friend"] });
  const ts = Date.now();
  const pairs = [];
  for (let i = 0; i < N; i++) {
    const pk = encodeURIComponent("store\np" + i);
    pairs.push([[...pRoot, pk].join("\n") + "\n\u0001" + k.id.pubHex, { hash: sharedBlob, meta: "", ts, sig: "00".repeat(64) }]);
  }
  await k.ledger.tree.setMany(pairs);
  k.trust.invalidatePolicy();

  const t0 = performance.now();
  await k.trust._localTrustIndex();
  const rebuildMs = performance.now() - t0;

  const t1 = performance.now();
  const hit = await k.trust.pathTagsFor(["store", "p9999"]);
  const lookupMs = performance.now() - t1;

  console.log("SCALE_10K_PATHS:", JSON.stringify({ n: N, rebuildMs: +rebuildMs.toFixed(1), lookupMs: +lookupMs.toFixed(2) }));
  ok(hit && hit.tags && hit.tags[0].tag === "friend" && rebuildMs < 2000 && lookupMs < 20,
    `10,000 circle-law paths rebuild cleanly (rebuild=${rebuildMs.toFixed(1)}ms, lookup=${lookupMs.toFixed(2)}ms)`);
}

// 6. Linear-growth ratio check on relation.apply (N = 100 / 200 / 400 / 2000 -> no quadratic blow-up!)
{
  const times = {};
  for (const N of [100, 200, 400, 2000]) {
    const k = await boot("cl-lin-" + N);
    const ch = [];
    for (let i = 0; i < N; i++) ch.push({ pub: (i + 1).toString(16).padStart(64, "0"), tid: "u" + i + "@x", tags: ["crowd"] });
    const t0 = performance.now();
    await k.call("relation.apply", { changes: ch });
    times[N] = performance.now() - t0;
  }
  const r400_100 = times[400] / Math.max(1, times[100]);
  const r2000_400 = times[2000] / Math.max(1, times[400]);
  console.log("LINEAR_GROWTH_MS:", JSON.stringify({
    n100: +times[100].toFixed(1), n200: +times[200].toFixed(1), n400: +times[400].toFixed(1), n2000: +times[2000].toFixed(1),
    ratio400_100: +r400_100.toFixed(2), ratio2000_400: +r2000_400.toFixed(2),
  }));
  // Purely linear: 4x N -> ratio ~4 (quadratic would be ~16); 5x N -> ratio ~5 (quadratic would be ~25)!
  ok(r400_100 < 8 && r2000_400 < 9,
    `relation.apply scales linearly (400/100=${r400_100.toFixed(2)}x, 2000/400=${r2000_400.toFixed(2)}x; n400=${times[400].toFixed(1)}ms, n2000=${times[2000].toFixed(1)}ms)`);
}

console.log(JSON.stringify({ ok: !fail, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
