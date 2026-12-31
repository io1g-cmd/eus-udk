// node test/like.mjs — core/like.js verification suite (fixed pass lines, numbers printed)
import { readFileSync } from "fs";
import { busy } from "./busy.mjs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { performance } from "perf_hooks";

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
  "core/topic.js", "core/activity.js", "core/pkg.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js", "core/bond.js",
  "vendor/noble-secp256k1-keccak.js", "core/outer.js", "core/matter.js", "core/round.js", "core/relation.js", "core/sense.js", "core/like.js",
  "core/devices.js", "core/mapkit.js", "core/place.js", "net/p2p.js", "net/greet.js", "net/port.js", "kernel.js",
]) (0, eval)(readFileSync(join(root, f), "utf8"));

const { LT } = globalThis;
const P = LT.Like._pure;

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error("FAIL:", n)); };
const lcg = (seed) => { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };

function canon(v) {
  if (v == null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
}

function stripHits(doc) {
  const cp = JSON.parse(JSON.stringify(doc));
  for (const k of Object.keys(cp.k || {})) delete cp.k[k].h;
  cp.dev = "";
  cp.ts = 0;
  return canon(cp);
}

const ACTS2 = [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }];
const ACTS3 = [{ id: "approve", label: "Approve" }, { id: "hold", label: "Hold" }, { id: "skip", label: "Skip" }];

async function testPure() {
  // ---- 1. Merge of 3 devices in every order (all 6 permutations) == 1 device trained on all ----
  const rnd1 = lcg(2026);
  const baseTs = 1760000000000;
  const dataset = [];
  for (let i = 0; i < 60; i++) {
    const friend = rnd1() < 0.55;
    const amt = Math.round(friend ? (10 + rnd1() * 25) : (120 + rnd1() * 400));
    const ts = baseTs + i * 3600000 * 3;
    const matter = {
      kind: "shop.ask",
      at: ["hub", "poc", "shop"],
      weight: i % 4,
      ts,
      from: { pub: "a".repeat(64), tags: friend ? ["friend"] : ["work"] },
      facts: [
        { k: { en: "Amount", "zh-tw": "金額" }, v: amt, was: amt - 5, t: "num", u: "TP" },
        { k: "Item", v: i % 2 ? "bread" : "tea", t: "text" },
      ],
    };
    const sense = { asker: { hop: friend ? 1 : 2 }, acts: [{ id: "yes", share: friend ? 80 : 25 }, { id: "no", share: friend ? 20 : 75 }] };
    const act = friend ? "yes" : "no";
    dataset.push({ id: "m" + i, matter, act, acts: ACTS2, sense, ts });
  }

  const single = P.emptyDoc("single");
  const devs = [P.emptyDoc("devA"), P.emptyDoc("devB"), P.emptyDoc("devC")];
  for (let i = 0; i < dataset.length; i++) {
    P.learnPair(single, single, dataset[i]);
    const d = devs[i % 3];
    P.learnPair(d, d, dataset[i]);
  }
  const perms = [
    [0, 1, 2], [0, 2, 1], [1, 0, 2],
    [1, 2, 0], [2, 0, 1], [2, 1, 0],
  ];
  const probe = { matter: dataset[0].matter, acts: ACTS2, sense: dataset[0].sense, ts: baseTs + 200 * 3600000 };
  const refPred = P.predictFromDoc(single, probe);
  const refCounts = stripHits(single);
  let allPermCountsEq = true, allPermPredsEq = true, allPermHitsEq = true;
  let firstHitSig = null;
  for (const pm of perms) {
    const m = P.mergeDocs(pm.map((idx) => devs[idx]));
    if (stripHits(m) !== refCounts) allPermCountsEq = false;
    const pr = P.predictFromDoc(m, probe);
    const hitSig = JSON.stringify(pr.hit);
    if (firstHitSig === null) firstHitSig = hitSig;
    else if (hitSig !== firstHitSig) allPermHitsEq = false;
    if (pr.n !== refPred.n || canon(pr.acts) !== canon(refPred.acts) || canon(pr.why) !== canon(refPred.why)) {
      allPermPredsEq = false;
    }
  }
  ok(allPermCountsEq, "3-device merge in all 6 orders equals 1 device counts exactly");
  ok(allPermPredsEq, "3-device merge in all 6 orders equals 1 device predictions (n, acts, why) exactly");
  ok(allPermHitsEq, "3-device merge hit summary is identical across all 6 merge orders");
  console.log("[1] 3-device merge: 6/6 orders exact =", allPermCountsEq && allPermPredsEq, "n =", refPred.n, "top =", refPred.acts[0].id, refPred.acts[0].p.toFixed(4));

  // ---- 2. Undo exact (pure) ----
  const uDoc = P.emptyDoc("undo");
  for (let i = 0; i < 12; i++) P.learnPair(uDoc, uDoc, dataset[i]);
  const beforeUndoJson = canon(uDoc);
  const beforeUndoPred = canon(P.predictFromDoc(uDoc, probe));
  const rec1 = P.learnPair(uDoc, uDoc, dataset[12]);
  const rec2 = P.learnPair(uDoc, uDoc, dataset[13]);
  P.unlearnPair(uDoc, uDoc, rec2);
  P.unlearnPair(uDoc, uDoc, rec1);
  ok(canon(uDoc) === beforeUndoJson, "pure undo restores doc byte-for-byte including counts and hits");
  ok(canon(P.predictFromDoc(uDoc, probe)) === beforeUndoPred, "pure undo restores predict() exactly");
  console.log("[2] pure undo exact =", canon(uDoc) === beforeUndoJson);

  // ---- 3. Under 8 examples -> null; realm fallback when kind < 8 & realm >= 8; why labels ----
  const fbDoc = P.emptyDoc("fb");
  for (let i = 0; i < 7; i++) P.learnPair(fbDoc, fbDoc, dataset[i]);
  ok(P.predictFromDoc(fbDoc, probe) === null, "under 8 examples returns null");
  P.learnPair(fbDoc, fbDoc, dataset[7]);
  const p8 = P.predictFromDoc(fbDoc, probe);
  ok(p8 !== null && p8.n === 8, "at 8 examples returns prediction with n=8");
  const sibMatter = Object.assign({}, dataset[0].matter, { kind: "shop.newkind" });
  const pRealm = P.predictFromDoc(fbDoc, { matter: sibMatter, acts: ACTS2, sense: dataset[0].sense });
  ok(pRealm !== null && pRealm.n === 8, "realm fallback works when kind has < 8 examples but realm has >= 8");
  ok(Array.isArray(refPred.why) && refPred.why.length > 0 && refPred.why.length <= 4, "why returns 1..4 top contributions");
  const hasSignedLabel = refPred.why.some((w) => (typeof w.k === "object" && w.k.en === "Amount") || w.k === "Item" || (typeof w.k === "object" && !!w.k["zh-tw"]));
  ok(hasSignedLabel && refPred.why.every((w) => typeof w.v === "string" && w.v.length > 0 && Number.isFinite(w.w)), "why carries signed label k, readable v, and finite w");
  console.log("[3] under-8=null, realm-fallback n =", pRealm.n, "why =", refPred.why.map((w) => `${typeof w.k === "object" ? w.k.en : w.k}=${w.v}->${w.act}(+${w.w})`).join(", "));

  // ---- 4. Calibration on held-out synthetic people with mixed habits (>= 85% right among p>=0.9) ----
  const rndC = lcg(9001);
  let hiN = 0, hiOk = 0, allN = 0, allOk = 0;
  for (let person = 0; person < 16; person++) {
    const doc = P.emptyDoc("cal" + person);
    for (let i = 0; i < 180; i++) {
      const friend = rndC() < 0.5;
      const small = rndC() < 0.5;
      const amt = Math.round(small ? (5 + rndC() * 15) : (150 + rndC() * 350));
      const ts = baseTs + i * 3600000 * 6;
      const matter = {
        kind: "cal.ask", at: ["hub", "cal"], weight: Math.floor(rndC() * 4), ts,
        from: { tags: [friend ? "friend" : "other"] },
        facts: [{ k: "amount", v: amt, t: "num" }, { k: "slot", v: "s" + Math.floor(rndC() * 4), t: "text" }],
      };
      const sense = { asker: { hop: friend ? 1 : 3 }, acts: [{ id: "yes", share: friend ? 86 : 14 }, { id: "no", share: friend ? 14 : 86 }] };
      let pYes;
      if (person < 4) pYes = (friend && small) ? 0.97 : (!friend && !small) ? 0.03 : 0.5;
      else if (person < 8) pYes = friend ? 0.95 : 0.07;
      else if (person < 12) pYes = small ? 0.80 : 0.20;
      else if (person < 14) pYes = 0.94;
      else pYes = 0.5;
      const act = rndC() < pYes ? "yes" : "no";
      if (i >= 60) {
        const pr = P.predictFromDoc(doc, { matter, acts: ACTS2, sense, ts });
        if (pr) {
          allN++;
          if (pr.acts[0].id === act) allOk++;
          if (pr.acts[0].p >= 0.9) { hiN++; if (pr.acts[0].id === act) hiOk++; }
        }
      }
      P.learnPair(doc, doc, { id: "c" + person + "_" + i, matter, act, acts: ACTS2, sense, ts });
    }
  }
  const hiAcc = hiN ? hiOk / hiN : 0;
  ok(hiN >= 50 && hiAcc >= 0.85, `calibration among p>=0.9 >= 85% (got ${(hiAcc * 100).toFixed(1)}%, ${hiOk}/${hiN})`);
  console.log(`[4] calibration: p>=0.9 accuracy = ${(hiAcc * 100).toFixed(1)}% (${hiOk}/${hiN}), overall = ${(allOk / allN * 100).toFixed(1)}% (${allOk}/${allN})`);

  // ---- 5. Random answerers give no confident predictions ----
  let randTotal = 0, randGe90 = 0, randMaxP = 0;
  for (let seed = 0; seed < 20; seed++) {
    const r = lcg(500 + seed);
    const doc = P.emptyDoc("rnd" + seed);
    for (let i = 0; i < 160; i++) {
      const ts = baseTs + i * 3600000 * 4;
      const matter = {
        kind: "rnd.k", at: ["hub", "rnd"], weight: Math.floor(r() * 4), ts,
        from: { tags: [r() < 0.5 ? "friend" : "work"] },
        facts: [{ k: "val", v: Math.floor(r() * 500), t: "num" }, { k: "tag", v: "g" + Math.floor(r() * 4), t: "text" }],
      };
      const act = r() < 0.5 ? "yes" : "no";
      const pr = P.predictFromDoc(doc, { matter, acts: ACTS2, ts });
      if (pr) {
        randTotal++;
        if (pr.acts[0].p > randMaxP) randMaxP = pr.acts[0].p;
        if (pr.acts[0].p >= 0.9) randGe90++;
      }
      P.learnPair(doc, doc, { id: "r" + seed + "_" + i, matter, act, acts: ACTS2, ts });
    }
  }
  ok(randGe90 === 0 && randMaxP < 0.9, `random answerers produce zero p>=0.9 predictions (got ${randGe90}/${randTotal}, maxP=${randMaxP.toFixed(4)})`);
  console.log(`[5] random answerers: p>=0.9 count = ${randGe90}/${randTotal}, maxP = ${randMaxP.toFixed(4)}`);

  // ---- 6. Changed habit is picked up within 40 answers ----
  const docShift = P.emptyDoc("shift");
  let flipAt = -1;
  for (let i = 0; i < 140; i++) {
    const ts = baseTs + i * 3600000 * 6;
    const isPal = i % 2 === 0;
    const matter = {
      kind: "door.shift", at: ["hub", "home", "door"], weight: 1, ts,
      from: { tags: [isPal ? "friend" : "other"] },
      facts: [{ k: "who", v: isPal ? "pal" : "guest", t: "text" }],
    };
    const act = i < 100 ? (isPal ? "yes" : "no") : (isPal ? "no" : "yes");
    if (i >= 100) {
      const pr = P.predictFromDoc(docShift, { matter, acts: ACTS2, ts });
      if (flipAt < 0 && pr && pr.acts[0].id === act) flipAt = i - 100;
    }
    P.learnPair(docShift, docShift, { id: "sh" + i, matter, act, acts: ACTS2, ts });
  }
  let postOk = 0;
  for (let j = 0; j < 20; j++) {
    const isPal = j % 2 === 0;
    const ts = baseTs + (141 + j) * 3600000 * 6;
    const matter = {
      kind: "door.shift", at: ["hub", "home", "door"], weight: 1, ts,
      from: { tags: [isPal ? "friend" : "other"] },
      facts: [{ k: "who", v: isPal ? "pal" : "guest", t: "text" }],
    };
    const pr = P.predictFromDoc(docShift, { matter, acts: ACTS2, ts });
    if (pr && pr.acts[0].id === (isPal ? "no" : "yes")) postOk++;
  }
  ok(flipAt >= 0 && flipAt <= 40, `changed habit picked up within 40 answers (flipped at +${flipAt})`);
  ok(postOk >= 18, `post-shift accuracy >= 90% on held-out (got ${postOk}/20)`);
  console.log(`[6] habit shift: flipped at answer +${flipAt} (limit 40), post-40 accuracy = ${postOk}/20`);

  // ---- 7. Asker flooding made-up facts cannot raise p for an act I never chose ----
  const docFlood = P.emptyDoc("flood");
  for (let i = 0; i < 40; i++) {
    const ts = baseTs + i * 3600000 * 2;
    const act = i % 2 === 0 ? "approve" : "hold"; // NEVER chose "skip"
    const matter = {
      kind: "req.flood", at: ["hub", "req"], weight: 1, ts,
      from: { tags: ["friend"] },
      facts: [{ k: "amt", v: i % 2 === 0 ? 10 : 500, t: "num" }],
    };
    P.learnPair(docFlood, docFlood, { id: "fl" + i, matter, act, acts: ACTS3, ts });
  }
  const cleanMatter = {
    kind: "req.flood", at: ["hub", "req"], weight: 1, ts: baseTs + 90 * 3600000,
    from: { tags: ["friend"] },
    facts: [{ k: "amt", v: 10, t: "num" }],
  };
  const floodedFacts = [{ k: "amt", v: 10, t: "num" }];
  for (let j = 0; j < 64; j++) floodedFacts.push({ k: "fake_fact_" + j, v: "made_up_" + j, t: "text" });
  const floodedMatter = Object.assign({}, cleanMatter, { facts: floodedFacts });
  const pClean = P.predictFromDoc(docFlood, { matter: cleanMatter, acts: ACTS3 });
  const pFlood = P.predictFromDoc(docFlood, { matter: floodedMatter, acts: ACTS3 });
  const pSkipClean = pClean.acts.find((a) => a.id === "skip").p;
  const pSkipFlood = pFlood.acts.find((a) => a.id === "skip").p;
  ok(pSkipFlood <= pSkipClean + 1e-12 && pSkipFlood < 0.05, `made-up fact flood cannot raise p for never-chosen act (clean=${pSkipClean.toFixed(6)}, flood=${pSkipFlood.toFixed(6)})`);
  console.log(`[7] anti-flood: never-chosen 'skip' p clean=${pSkipClean.toFixed(6)} vs flooded=${pSkipFlood.toFixed(6)}`);

  // ---- 8. Hostile inputs (__proto__, constructor, NaN, Infinity, huge strings) ----
  const docH = P.emptyDoc("hostile");
  const huge = "X".repeat(1024 * 1024);
  const hostileMatter = {
    kind: "__proto__",
    at: ["__proto__", "constructor", "prototype", huge],
    weight: NaN,
    ts: Infinity,
    from: { pub: huge, tags: ["__proto__", "constructor", "prototype", huge, 123, null] },
    facts: [
      { k: "__proto__", v: "__proto__", t: "text" },
      { k: "constructor", v: NaN, was: Infinity, t: "num" },
      { k: "prototype", v: -Infinity, was: NaN, t: "num" },
      { k: huge, v: huge, t: "text" },
      null,
      42,
    ],
  };
  let hostileThrew = false;
  try {
    P.learnPair(docH, docH, { id: "__proto__", matter: hostileMatter, act: "__proto__", acts: [{ id: "__proto__" }, { id: "constructor" }], ts: NaN });
    P.learnPair(docH, docH, { id: "ok1", matter: Object.assign({}, hostileMatter, { kind: "safe.k", at: ["hub", "safe"] }), act: "ok", acts: [{ id: "ok" }, { id: "no" }], ts: -999999 });
    P.predictFromDoc(docH, { matter: hostileMatter, acts: [{ id: "__proto__" }, { id: "ok" }], sense: { asker: { hop: NaN }, acts: [{ id: "__proto__", share: Infinity }, { id: "ok", share: -5 }] } });
    P.sanitizeDoc(JSON.parse('{"__proto__":{"polluted":true},"k":{"__proto__":{"e":{"1":{"n":5,"a":{"__proto__":5},"f":{}}}}}}'), "h");
  } catch (e) {
    hostileThrew = true;
    console.error("hostile error:", e);
  }
  ok(!hostileThrew && ({}).polluted === undefined && Object.prototype.polluted === undefined, "hostile inputs do not throw or pollute prototypes");
  console.log("[8] hostile inputs safe =", !hostileThrew && ({}).polluted === undefined);

  // ---- 9. Size cap <= 256 KB with deterministic eviction ----
  function buildHeavyDoc() {
    const d = P.emptyDoc("heavy");
    for (let i = 0; i < 650; i++) {
      const ts = baseTs + i * 3600000;
      const facts = [];
      for (let j = 0; j < 10; j++) facts.push({ k: "f" + j, v: "u_" + i + "_" + j, t: "text" });
      P.learnPair(d, d, {
        id: "hv" + i,
        matter: { kind: "heavy.k" + (i % 5), at: ["hub", "heavy"], weight: i % 4, ts, from: { tags: ["t" + (i % 7)] }, facts },
        act: i % 2 === 0 ? "yes" : "no",
        acts: ACTS2,
        ts,
      });
    }
    return d;
  }
  const heavy1 = buildHeavyDoc();
  const heavy2 = buildHeavyDoc();
  const rawBytes = P.utf8Bytes(JSON.stringify(heavy1));
  const cap1 = P.enforceCap(heavy1, P.MAX_BYTES);
  const cap2 = P.enforceCap(heavy2, P.MAX_BYTES);
  ok(rawBytes > P.MAX_BYTES, `test actually exceeded 256 KB before eviction (${rawBytes} bytes)`);
  ok(cap1.bytes <= P.MAX_BYTES && P.utf8Bytes(JSON.stringify(heavy1)) <= P.MAX_BYTES, `size cap enforces <= 256 KB (${cap1.bytes} bytes)`);
  ok(canon(heavy1) === canon(heavy2), "eviction is 100% deterministic");
  console.log(`[9] size cap: ${rawBytes} B -> ${cap1.bytes} B (cap ${P.MAX_BYTES} B, evicted ${cap1.evicted}, deterministic=${canon(heavy1) === canon(heavy2)})`);

  // ---- 10. Timings: update < 1 ms ----
  const tDoc = P.emptyDoc("bench");
  const times = [];
  for (let i = 0; i < 1000; i++) {
    const ts = baseTs + i * 3600000;
    const matter = {
      kind: "bench.k", at: ["hub", "bench"], weight: i % 4, ts,
      from: { tags: ["friend", "team"] },
      facts: [{ k: "amt", v: (i % 50) * 10, was: (i % 50) * 9, t: "num" }, { k: "zone", v: "z" + (i % 8), t: "text" }],
    };
    const sense = { asker: { hop: 1 }, acts: [{ id: "yes", share: 75 }, { id: "no", share: 25 }] };
    const t0 = performance.now();
    P.learnPair(tDoc, tDoc, { id: "b" + i, matter, act: i % 3 === 0 ? "no" : "yes", acts: ACTS2, sense, ts });
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
  const p99Ms = times[Math.floor(times.length * 0.99)];
  const maxMs = times[times.length - 1];
  const slow = busy(); ok(avgMs < 1.0 * slow && p99Ms < 1.0 * slow, `update timing < 1 ms x ${slow.toFixed(1)} (avg=${avgMs.toFixed(4)}ms, p99=${p99Ms.toFixed(4)}ms)`);
  console.log(`[10] timings (1000 updates): avg = ${avgMs.toFixed(4)} ms, p99 = ${p99Ms.toFixed(4)} ms, max = ${maxMs.toFixed(4)} ms`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bootDevice(id, deviceId) {
  const ledger = new LT.Ledger(await LineTree.open({ backend: "memory" }));
  const blobs = new LT.BlobStore(await LineTree.open({ backend: "memory" }));
  const local = new LT.Local(await LineTree.open({ backend: "memory" }));
  if (deviceId) await local.set(["os", "device-id"], deviceId);
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const k = await LT.Kernel.boot(id, { ledger, blobs, local, trust, db });
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  try { LT.Activity.stop(k); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

async function restartDevice(oldK, wipeLocal = false) {
  const id = oldK.id;
  const ledgerTree = oldK.ledger.tree;
  const blobsTree = oldK.blobs.tree;
  const local = wipeLocal ? new LT.Local(await LineTree.open({ backend: "memory" })) : oldK.local;
  const devId = oldK._deviceId;
  if (wipeLocal && devId) await local.set(["os", "device-id"], devId);
  try { LT.Like.stop(oldK); } catch {}
  try { LT.Activity.stop(oldK); } catch {}
  try { oldK.port.stop(); } catch {}
  try { clearInterval(oldK._gcTimer); } catch {}
  const ledger = new LT.Ledger(ledgerTree);
  const blobs = new LT.BlobStore(blobsTree);
  const trust = new LT.Trust(ledger, blobs, id);
  const db = new LT.PathDB(ledger, blobs, trust, id);
  const k = await LT.Kernel.boot(id, { ledger, blobs, local, trust, db });
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  try { LT.Activity.stop(k); } catch {}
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
  for (const item of JSON.parse(JSON.stringify(wire))) {
    for (const [, b64] of Object.entries(item.blobs)) {
      await to.blobs.put(Uint8Array.from(Buffer.from(b64, "base64")));
    }
    await to.ledger.merge(item.c);
  }
}

async function testKernel() {
  const idOwner = await LT.deriveIdentity(["like", "owner", "one"], "owner@x");
  const idAsker = await LT.deriveIdentity(["like", "asker", "two"], "asker@x");
  let owner = await bootDevice(idOwner, "dev-owner");
  const asker = await bootDevice(idAsker, "dev-asker");

  await owner.call("people.link", [asker.id.traceid, asker.id.pubHex, "friend"]);
  await asker.call("people.link", [owner.id.traceid, owner.id.pubHex, "friend"]);

  // ---- 11. Automatic answers (matter.way) do NOT teach; hand answers DO teach; kernel undo exact ----
  await owner.call("matter.way", {
    save: {
      id: "auto-ok",
      match: { kind: "auto.kind", at: ["hub", "home", "auto"] },
      then: { act: "yes" },
    },
  });
  const autoPaths = [];
  for (let i = 0; i < 10; i++) {
    const r = await asker.call("matter.raise", [{
      kind: "auto.kind",
      text: "Auto item #" + i,
      facts: [{ k: "level", v: i, t: "num" }],
      acts: ACTS2,
      weight: 1,
    }, { at: ["hub", "home", "auto"] }]);
    autoPaths.push(r.path);
  }
  await carryJson(asker, owner, ["hub", "home", "auto"]);
  await sleep(80);
  const autoLog = await owner.call("matter.log", { auto: true, limit: 50 });
  const predAuto = await LT.Like.predict(owner, {
    matter: { kind: "auto.kind", at: ["hub", "home", "auto"], from: { pub: asker.id.pubHex, tags: ["friend"] }, facts: [{ k: "level", v: 3, t: "num" }], weight: 1 },
    acts: ACTS2,
  });
  ok(autoLog.total >= 10, `automatic way answered >= 10 matters (got ${autoLog.total})`);
  ok(predAuto === null && LT.Like.info(owner).total === 0, "automatic answers do NOT teach the learner");
  console.log(`[11a] automatic ways: way-answered=${autoLog.total}, learner total=${LT.Like.info(owner).total}, predict=${predAuto}`);

  const handPaths = [];
  for (let i = 0; i < 11; i++) {
    const r = await asker.call("matter.raise", [{
      kind: "door.entry",
      text: "Door #" + i,
      facts: [{ k: { en: "Door", "zh-tw": "門" }, v: i % 2 === 0 ? "front" : "back", t: "text" }, { k: "temp", v: 20 + i, t: "num", u: "C" }],
      acts: ACTS2,
      weight: 1,
    }, { at: ["hub", "home", "door"] }]);
    handPaths.push(r.path);
  }
  await carryJson(asker, owner, ["hub", "home", "door"]);
  await sleep(40);
  for (let i = 0; i < 10; i++) {
    await owner.call("matter.answer", { paths: [handPaths[i]], act: i % 2 === 0 ? "yes" : "no" });
  }
  const doorProbe = {
    matter: { kind: "door.entry", at: ["hub", "home", "door"], from: { pub: asker.id.pubHex, tags: ["friend"] }, facts: [{ k: { en: "Door", "zh-tw": "門" }, v: "front", t: "text" }, { k: "temp", v: 22, t: "num", u: "C" }], weight: 1 },
    acts: ACTS2,
  };
  const pred10 = await LT.Like.predict(owner, doorProbe);
  ok(pred10 !== null && pred10.n === 10 && pred10.acts[0].id === "yes" && pred10.hit.of === 2, `10 hand answers taught learner (n=${pred10 && pred10.n}, top=${pred10 && pred10.acts[0].id}, hit=${pred10 && pred10.hit.ok}/${pred10 && pred10.hit.of})`);

  // Kernel undo exact
  const pred10Json = canon(pred10);
  const ans11 = await owner.call("matter.answer", { paths: [handPaths[10]], act: "no" });
  const pred11 = await LT.Like.predict(owner, doorProbe);
  ok(pred11.n === 11, "11th hand answer incremented n to 11");
  await owner.call("matter.undo", { batch: ans11.batch });
  const predAfterUndo = await LT.Like.predict(owner, doorProbe);
  ok(predAfterUndo.n === 10 && canon(predAfterUndo) === pred10Json, "kernel matter.undo unlearns exact counts and restores predict()");
  console.log(`[11b] hand + kernel undo: n=10 -> 11 -> undo -> ${predAfterUndo.n}, exact=${canon(predAfterUndo) === pred10Json}`);

  // ---- 12. activity/ cut from friend sync + signed doc location ----
  await LT.Like.flush(owner);
  const docPath = [...owner.trust.activityHome(), "sense", "dev-owner"];
  const signedDoc = await owner.db.resolveJSON(docPath);
  const friendAccess = await owner.trust.accessAt(docPath, asker.id.pubHex, { dir: "sup", jobRoot: "activity" });
  ok(signedDoc && signedDoc.v === 1 && signedDoc.dev === "dev-owner", "signed device doc written to activity/<me>/sense/<deviceId>");
  ok(friendAccess && friendAccess.ok === false, `activity/ is cut from friend sync (reason=${friendAccess && friendAccess.reason})`);
  console.log(`[12] activity cut: docPath=/${docPath.join("/")}, friendAccess.ok=${friendAccess.ok} (${friendAccess.reason})`);

  // ---- 13. Restart persistence + no double-replay + forget across restart ----
  owner = await restartDevice(owner, false);
  const predRestart = await LT.Like.predict(owner, doorProbe);
  ok(predRestart && predRestart.n === 10 && canon(predRestart) === pred10Json, "restart restores exact model with zero double-replay");
  // Also test restart with wiped k.local (ledger still has activity/<me>/sense/dev-owner)
  owner = await restartDevice(owner, true);
  const predWipedLocal = await LT.Like.predict(owner, doorProbe);
  ok(predWipedLocal && predWipedLocal.n === 10 && canon(predWipedLocal) === pred10Json, "restart with wiped local store loads signed doc without double-replay");
  await LT.Like.forget(owner, { kind: "door.entry" });
  const predForgotten = await LT.Like.predict(owner, doorProbe);
  ok(predForgotten === null, "forget({kind}) clears kind and its realm contribution");
  owner = await restartDevice(owner, false);
  const predAfterForgetRestart = await LT.Like.predict(owner, doorProbe);
  ok(predAfterForgetRestart === null, "forget({kind}) persists across restart");
  console.log("[13] restart & forget: exact restore =", canon(predRestart) === pred10Json, "wipedLocal =", canon(predWipedLocal) === pred10Json, "forget persisted =", predAfterForgetRestart === null);

  // ---- 14. Live 3-device signed-tree sync (each device writes only its own doc, sum is model) ----
  const idMulti = await LT.deriveIdentity(["like", "multi", "id"], "multi@x");
  const dA = await bootDevice(idMulti, "devA");
  const dB = await bootDevice(idMulti, "devB");
  const dC = await bootDevice(idMulti, "devC");
  const dRef = await bootDevice(idMulti, "devRef");
  for (const d of [dA, dB, dC, dRef]) {
    await d.call("people.link", [asker.id.traceid, asker.id.pubHex, "friend"]);
  }
  const mPaths = [];
  for (let i = 0; i < 12; i++) {
    const r = await asker.call("matter.raise", [{
      kind: "multi.vote",
      text: "Vote #" + i,
      facts: [{ k: "side", v: i % 2 === 0 ? "left" : "right", t: "text" }],
      acts: ACTS2,
      weight: 1,
    }, { at: ["hub", "multi"] }]);
    mPaths.push(r.path);
  }
  for (const d of [dA, dB, dC, dRef]) await carryJson(asker, d, ["hub", "multi"]);
  await sleep(30);
  const group = [dA, dB, dC];
  for (let i = 0; i < 12; i++) {
    const act = i % 2 === 0 ? "yes" : "no";
    await group[i % 3].call("matter.answer", { paths: [mPaths[i]], act });
    await dRef.call("matter.answer", { paths: [mPaths[i]], act });
  }
  for (const d of [dA, dB, dC, dRef]) await LT.Like.flush(d);
  // Carry activity/<me>/sense between dA, dB, dC in distinct orders
  const sensePrefix = [...dA.trust.activityHome(), "sense"];
  await carryJson(dB, dA, sensePrefix);
  await carryJson(dC, dA, sensePrefix);
  await carryJson(dC, dB, sensePrefix);
  await carryJson(dA, dB, sensePrefix);
  await sleep(30);
  const mProbe = {
    matter: { kind: "multi.vote", at: ["hub", "multi"], from: { pub: asker.id.pubHex, tags: ["friend"] }, facts: [{ k: "side", v: "left", t: "text" }], weight: 1 },
    acts: ACTS2,
  };
  // Arrivals are read as they come; what matters is that all of it gets there, not within how many ms.
  let waited = 0; for (; waited < 3000; waited += 30) { const [x, y] = [await LT.Like.predict(dA, mProbe), await LT.Like.predict(dB, mProbe)]; if (x && y && x.n === 12 && y.n === 12) break; await sleep(30); }
  console.log('[14] all there after', waited, 'ms');
  const pA = await LT.Like.predict(dA, mProbe);
  const pB = await LT.Like.predict(dB, mProbe);
  const pRef = await LT.Like.predict(dRef, mProbe);
  ok(pA && pB && pRef && pA.n === 12 && pB.n === 12 && pRef.n === 12, `live 3-device sync reached n=12 (A=${pA && pA.n}, B=${pB && pB.n}, ref=${pRef && pRef.n})`);
  ok(canon(pA.acts) === canon(pRef.acts) && canon(pB.acts) === canon(pRef.acts), "live 3-device signed-tree merge equals 1 device trained on all");
  console.log(`[14] live 3-device sync: devices=${LT.Like.info(dA).devices.join(",")}, A==B==Ref exact=${canon(pA.acts) === canon(pRef.acts) && canon(pB.acts) === canon(pRef.acts)}`);

  // ---- 15. First-start history replay (when no sense doc exists yet) ----
  const idHist = await LT.deriveIdentity(["like", "hist", "id"], "hist@x");
  let kHist = await bootDevice(idHist, "devH");
  LT.Like.stop(kHist); // detach Like before hand answers to simulate pre-Like history
  await kHist.call("people.link", [asker.id.traceid, asker.id.pubHex, "friend"]);
  await carryJson(asker, kHist, ["hub", "multi"]);
  await sleep(20);
  for (let i = 0; i < 9; i++) {
    await kHist.call("matter.answer", { paths: [mPaths[i]], act: i % 2 === 0 ? "yes" : "no" });
  }
  kHist = await restartDevice(kHist, true); // fresh boot with existing hand answers in ledger, no sense doc yet
  const pHist = await LT.Like.predict(kHist, mProbe);
  ok(pHist && pHist.n === 9, `first-start replays existing hand history once (got n=${pHist && pHist.n})`);
  kHist = await restartDevice(kHist, false);
  const pHist2 = await LT.Like.predict(kHist, mProbe);
  ok(pHist2 && pHist2.n === 9, `second restart does not double-replay history (got n=${pHist2 && pHist2.n})`);
  console.log(`[15] first-start replay: n=${pHist && pHist.n}, after second restart n=${pHist2 && pHist2.n}`);
}

await testPure();
await testKernel();
console.log(`ALL: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
