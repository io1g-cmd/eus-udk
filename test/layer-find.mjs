// node test/layer-find.mjs — comprehensive tests & 100k realms / 1M matters benchmarks
// for layer.find and layer.next in core/layer.js.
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

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name, name], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  return k;
}

async function testDocsRegistration() {
  const k = await bootNode("find-docs");
  const api = k._svc && k._svc.get("layer");
  const docs = k._docs && k._docs.get("layer");
  ok(!!api && typeof api.find === "function" && typeof api.next === "function", "layer.find and layer.next registered on service api");
  const dFind = docs && docs.find;
  const dNext = docs && docs.next;
  ok(!!dFind && typeof dFind.hint === "string" && !!dFind.sig && dFind.readOnly === true, "layer.find has hint, sig, readOnly:true");
  ok(!!dNext && typeof dNext.hint === "string" && !!dNext.sig && dNext.readOnly === true, "layer.next has hint, sig, readOnly:true");
  const cat = k.catalog({ readOnly: true });
  ok(cat.cmds.some((c) => c.key === "layer.find" && c.hasDocs) && cat.cmds.some((c) => c.key === "layer.next" && c.hasDocs), "layer.find and layer.next appear in readOnly OS catalog for ops & mi");
}

async function testDeepFindFeatures() {
  const k = await bootNode("find-deep");
  const ix = LT.Matter._state(k).ix;
  const friend = pubOf(10);
  const stranger = pubOf(11);
  await k.call("people.link", ["friend@x", friend, "friend"]);

  // Multi-depth declared objects with multilingual labels (en, zh-tw, zh-cn, ja) & facets & parts
  await k.call("layer.set", {
    path: ["world"],
    body: {
      v: "eus.layer/1",
      label: { en: "Old World", "zh-tw": "舊世界", "zh-cn": "旧世界" },
      kind: "game",
      facets: [
        { id: "path", label: "Path", levels: [{ by: { seg: 0 } }] },
        { id: "region", label: "Region", levels: [{ by: { seg: 0 }, names: { harbour: { en: "Grand Harbour", "zh-tw": "大海港" } } }] },
        { id: "parts", label: "Parts", levels: [{ by: { part: true } }] },
      ],
      parts: [{ ref: "/world/harbour/toll", label: { en: "Port Toll", "zh-tw": "港口過路費" } }],
    },
  });
  await k.call("layer.set", {
    path: ["world", "harbour"],
    body: {
      v: "eus.layer/1",
      label: { en: "Harbour", "zh-tw": "海港", "zh-cn": "海港", ja: "港湾" },
      kind: "district",
      facets: [
        { id: "path", label: "Path", levels: [{ by: { seg: 0 } }] },
        {
          id: "side",
          label: { en: "Faction", "zh-tw": "陣營" },
          levels: [{
            by: { fact: "side" },
            names: {
              ash: { en: "Ash Clan", "zh-tw": "灰燼氏族" },
              river: { en: "River Guild", "zh-tw": "河岸公會" },
            },
          }],
        },
        { id: "kind", label: "Kind", levels: [{ by: { kind: true } }] },
      ],
    },
  });
  await k.call("layer.set", {
    path: ["world", "harbour", "toll"],
    body: {
      v: "eus.layer/1",
      label: { en: "Toll Gate", "zh-tw": "收費站", "zh-cn": "收费站" },
      kind: "checkpoint",
      facets: [{ id: "kind", label: "Kind", levels: [{ by: { kind: true } }] }],
    },
  });
  // Another object ALSO listing /world/harbour/toll as a part (must still deduplicate to ONE canonical result!)
  await k.call("layer.set", {
    path: ["guild"],
    body: {
      v: "eus.layer/1",
      label: "Merchant Guild",
      facets: [{ id: "parts", label: "Parts", levels: [{ by: { part: true } }] }],
      parts: [{ ref: "/world/harbour/toll", label: "Guild Toll" }],
    },
  });

  // Add matters at deep paths: declared + undeclared matter-only realm
  const now = Date.now();
  ix.add({
    at: ["world", "harbour", "toll"], id: "m1", kind: "harbour.duty", actSig: "ok", group: "",
    fromPub: friend, ts: now, due: now - 5000, weight: 2, state: 0,
    body: { v: "eus.matter/1", kind: "harbour.duty", text: "Duty collection", facts: [{ k: "side", v: "ash", t: "text" }], acts: [{ id: "ok", label: "OK" }], weight: 2 },
  });
  ix.add({
    at: ["world", "harbour", "east", "pier"], id: "m2", kind: "pier.dock", actSig: "ok", group: "",
    fromPub: stranger, ts: now, due: 0, weight: 1, state: 0,
    body: { v: "eus.matter/1", kind: "pier.dock", text: "Docking request", facts: [{ k: "side", v: "river", t: "text" }], acts: [{ id: "ok", label: "OK" }], weight: 1 },
  });
  // Undeclared round-only realm (no matters, no .layer!)
  await k.call("round.open", { at: ["council", "budget2026"], title: { en: "Annual Budget", "zh-tw": "年度預算" }, rule: { pass: "half" } });

  // Installed program under /hub
  await k.db.write(["hub", "starship"], LT.U.utf8("container.textContent='hi';"), { kind: "app", name: "Starship Navigator", description: "Deep space chart" });
  await k.install({ path: ["hub", "starship"], name: "Starship Navigator", shelf: ["Games"] });

  // 1. Multi-word cross-level query: 'harbour toll' -> /world/harbour/toll
  const rCross = await k.call("layer.find", { q: "harbour toll" });
  ok(rCross.items.length >= 1 && rCross.items[0].ref === "/world/harbour/toll", `cross-level 'harbour toll' finds /world/harbour/toll (got ${rCross.items[0] && rCross.items[0].ref})`);
  ok(rCross.items[0].crumbs.length === 3 && rCross.items[0].crumbs[1].ref === "/world/harbour", "crumbs include ancestor refs & labels");
  ok(rCross.items[0].n === 1 && rCross.items[0].late === 1, "counts n & late accurately");
  // Deduplication check: /world/harbour/toll appears ONCE despite multiple facets & parts reaching it!
  const tollCount = rCross.items.filter((x) => x.ref === "/world/harbour/toll").length;
  ok(tollCount === 1, `canonical deduplication: /world/harbour/toll appears once (got ${tollCount})`);

  // 2. Multilingual search (zh-tw, zh-cn, ja)
  const rJa = await k.call("layer.find", { q: "港湾" });
  ok(rJa.items.some((x) => x.ref === "/world/harbour"), "finds Japanese label '港湾'");
  const rCn = await k.call("layer.find", { q: "收费站" });
  ok(rCn.items.some((x) => x.ref === "/world/harbour/toll"), "finds Simplified Chinese label '收费站'");

  // 3. CJK without spaces across levels! ('海港收費' = '海港' at parent + '收費站' at child)
  const rCjkCross = await k.call("layer.find", { q: "海港收費" });
  ok(rCjkCross.items.length >= 1 && rCjkCross.items[0].ref === "/world/harbour/toll", `CJK without spaces '海港收費' finds /world/harbour/toll (got ${rCjkCross.items[0] && rCjkCross.items[0].ref})`);
  const rCjkFull = await k.call("layer.find", { q: "海港收費站" });
  ok(rCjkFull.items.some((x) => x.ref === "/world/harbour/toll"), "CJK without spaces '海港收費站' finds /world/harbour/toll");
  const rCjkSingle = await k.call("layer.find", { q: "港" });
  ok(rCjkSingle.items.some((x) => x.ref === "/world/harbour"), "single CJK char '港' matches");
  const rMixed = await k.call("layer.find", { q: "海港 toll" });
  ok(rMixed.items.some((x) => x.ref === "/world/harbour/toll"), "mixed CJK + Latin '海港 toll' matches");

  // 4. Facet values in multiple languages + ref compatibility with layer.tree / matter.view / round.list
  const rFacetEn = await k.call("layer.find", { q: "Ash Clan" });
  const ashHit = rFacetEn.items.find((x) => x.ref === "/world/harbour~side=ash");
  ok(!!ashHit && ashHit.n === 1 && ashHit.why.includes("facet"), `facet value 'Ash Clan' returns /world/harbour~side=ash with n=1 (got ${JSON.stringify(ashHit)})`);
  const rFacetZh = await k.call("layer.find", { q: "灰燼氏族" });
  ok(rFacetZh.items.some((x) => x.ref === "/world/harbour~side=ash"), "facet value in zh-tw '灰燼氏族' finds /world/harbour~side=ash");
  // Verify ref compatibility with layer.tree, matter.view, round.list!
  const trAsh = await k.call("layer.tree", { ref: ashHit.ref });
  const mvAsh = await k.call("matter.view", { ref: ashHit.ref });
  const rlAsh = await k.call("round.list", { ref: ashHit.ref });
  ok(trAsh.total === 1 && mvAsh.total === 1 && Array.isArray(rlAsh), "facet ref from layer.find is compatible with layer.tree, matter.view, round.list");

  // 5. Matter kind search & undeclared matter-only realm
  const rKind = await k.call("layer.find", { q: "pier.dock" });
  ok(rKind.items.some((x) => x.ref === "/world/harbour/east/pier"), "finds undeclared realm by matter kind 'pier.dock'");
  const rUndecl = await k.call("layer.find", { q: "east pier" });
  ok(rUndecl.items.some((x) => x.ref === "/world/harbour/east/pier"), "finds undeclared matter-only realm across depths 'east pier'");

  // 6. Round-only realm (by path and by round title!)
  const rRoundPath = await k.call("layer.find", { q: "budget2026" });
  ok(rRoundPath.items.some((x) => x.ref === "/council/budget2026" && x.n === 1 && x.why.includes("round")), "finds round-only realm by path");
  const rRoundTitle = await k.call("layer.find", { q: "年度預算", lens: "round" });
  ok(rRoundTitle.items.some((x) => x.ref === "/council/budget2026" && x.n === 1), "finds round-only realm by localized round title under lens:'round'");

  // 7. Installed /hub program
  const rApp = await k.call("layer.find", { q: "Starship" });
  ok(rApp.items.some((x) => x.ref === "/hub/starship" && x.why.includes("app")), "finds installed /hub program by name");

  // 8. `from` proximity ("start near here")
  ix.add({ at: ["north", "market"], id: "nm1", kind: "m.a", actSig: "ok", group: "", fromPub: stranger, ts: now, due: 0, weight: 1, state: 0 });
  ix.add({ at: ["south", "market"], id: "sm1", kind: "m.a", actSig: "ok", group: "", fromPub: stranger, ts: now, due: 0, weight: 1, state: 0 });
  const rFromSouth = await k.call("layer.find", { q: "market", from: "/south" });
  ok(rFromSouth.items[0] && rFromSouth.items[0].ref === "/south/market" && rFromSouth.items[0].why.includes("near"), "`from: '/south'` ranks /south/market first");
  const rFromNorth = await k.call("layer.find", { q: "market", from: "/north" });
  ok(rFromNorth.items[0] && rFromNorth.items[0].ref === "/north/market", "`from: '/north'` ranks /north/market first");

  // 9. Empty q returns what concerns me most right now
  const rEmpty = await k.call("layer.find", { q: "" });
  ok(rEmpty.items.length > 0 && rEmpty.items[0].ref === "/world/harbour/toll", `empty q puts urgent circle+late realm first (got ${rEmpty.items[0] && rEmpty.items[0].ref})`);

  // 10. Pagination with limit & after
  const p1 = await k.call("layer.find", { q: "", limit: 2 });
  const p2 = await k.call("layer.find", { q: "", limit: 2, after: p1.next });
  ok(p1.items.length === 2 && !!p1.next && p2.items.length >= 1 && p1.items[0].ref !== p2.items[0].ref, "layer.find pagination works with after/next");
}

async function testRankingSecuritySpamAndClaimed() {
  const me = await bootNode("find-sec-me");
  const spammer = await bootNode("find-sec-spam");
  const friend = await bootNode("find-sec-friend");
  await me.call("people.link", [friend.id.traceid, friend.id.pubHex, "friend"]);
  const ix = LT.Matter._state(me).ix;
  const now = Date.now();

  // Real realm that concerns me (friend matter + my answer) with a longer label
  await me.call("layer.set", {
    path: ["city", "harbour"],
    body: { v: "eus.layer/1", label: "City Harbour District", accepts: { from: "friend" }, facets: [{ id: "kind", label: "Kind", levels: [{ by: { kind: true } }] }] },
  });
  ix.add({ at: ["city", "harbour"], id: "c1", kind: "city.ask", actSig: "ok", group: "", fromPub: friend.id.pubHex, ts: now, due: now - 1000, weight: 2, state: 0 });
  ix.add({ at: ["city", "harbour"], id: "c2", kind: "city.ask", actSig: "ok", group: "", fromPub: friend.id.pubHex, ts: now, due: 0, weight: 1, state: 1 }); // mine!

  // Another realm I recently used (via pkg.usage)
  await me.db.write(["hub", "harbourapp"], LT.U.utf8("1;"), { kind: "app", name: "Harbour App" });
  await me.install({ path: ["hub", "harbourapp"], name: "Harbour App" });
  await me.local.set(["pkg", "usage"], { "hub/harbourapp": { n: 5, last: now } });

  // Spammer signs 2,000 .layer declarations with EXACT label "harbour" + injects 4,000 spam matters from spammer!
  const spamBody = { v: "eus.layer/1", label: "harbour", facets: [{ id: "path", label: "Path", levels: [] }] };
  const sState = LT.Layer._state(me);
  const spamBytes = LT.U.utf8(JSON.stringify(spamBody));
  const spamHash = LT.U.hex(await LT.U.sha256(spamBytes));
  await me.blobs.put(spamBytes);
  const tsBase = Date.now();
  // Create 2,000 spammer ledger records (signed on first, direct claim records for speed while keeping real spammer pubHex)
  const firstCl = await spammer.db.writeJSON(["spam", "s0", ".layer"], spamBody);
  await me.ledger.merge(firstCl);
  for (let i = 0; i < 2000; i++) {
    const pk = "spam\ns" + i;
    if (i > 0) {
      await me.ledger.merge({ path: pk + "\n.layer", pub: spammer.id.pubHex, hash: spamHash, ts: tsBase + i, sig: firstCl.sig });
    }
    sState.knownLayers.add(pk);
    sState.findIx.dirtyDecls.add(pk);
    // Spammer even floods 2 open+late matters on each spam object (4,000 spam matters total!)
    ix.add({ at: ["spam", "s" + i], id: "sp" + i + "a", kind: "sp.k", actSig: "ok", group: "", fromPub: spammer.id.pubHex, ts: now, due: now - 1000, weight: 3, state: 0, skipPathMap: true });
    ix.add({ at: ["spam", "s" + i], id: "sp" + i + "b", kind: "sp.k", actSig: "ok", group: "", fromPub: spammer.id.pubHex, ts: now, due: now - 1000, weight: 3, state: 0, skipPathMap: true });
  }
  sState.declVer++;

  const rSpam = await me.call("layer.find", { q: "harbour", limit: 10 });
  ok(rSpam.items[0] && rSpam.items[0].ref === "/city/harbour", `real realm concerns me outranks 2,000 spammer exact-label objects (got #1=${rSpam.items[0] && rSpam.items[0].ref})`);
  ok(rSpam.items[1] && rSpam.items[1].ref === "/hub/harbourapp", `recently used app outranks 2,000 spammer objects (got #2=${rSpam.items[1] && rSpam.items[1].ref})`);

  // Claimed-but-unconfirmed belonging: stranger claims `in: [["city", "phantom"]]` and `in: [["city", "harbour"]]`
  const bClaim = { v: "eus.matter/1", kind: "city.ask", text: "let me in", facts: [], acts: [{ id: "ok", label: "OK" }], weight: 3, in: [["city", "phantom"], ["city", "harbour"]] };
  ix.add({ at: ["outside"], id: "cl1", kind: "city.ask", actSig: "ok", group: "", fromPub: spammer.id.pubHex, ts: now, due: now - 1000, weight: 3, state: 0, body: bClaim });

  const rPhantom = await me.call("layer.find", { q: "phantom" });
  const ph = rPhantom.items.find((x) => x.ref === "/city/phantom");
  ok(!!ph && ph.n === 0 && ph.late === 0 && ph.why.includes("claimed"), `claimed-only realm has n=0, late=0, why includes 'claimed' (got ${JSON.stringify(ph)})`);

  const rHarbAfter = await me.call("layer.find", { q: "City Harbour" });
  const hb = rHarbAfter.items.find((x) => x.ref === "/city/harbour");
  ok(!!hb && hb.n === 1 && hb.why.includes("claimed"), `existing realm with unconfirmed in-link keeps n=1 (not 2) and marks 'claimed' in why (got n=${hb && hb.n}, why=${JSON.stringify(hb && hb.why)})`);

  // Control characters & oversized untrusted labels sanitized as plain text
  const dirtyLabel = "Safe\x00\x07\nTitle " + "x".repeat(300);
  await me.call("layer.set", { path: ["clean-test"], body: { v: "eus.layer/1", label: dirtyLabel, facets: [{ id: "path", label: "Path", levels: [] }] } });
  const rClean = await me.call("layer.find", { q: "Safe" });
  const clItem = rClean.items.find((x) => x.ref === "/clean-test");
  ok(!!clItem && typeof clItem.label === "string" && clItem.label.length <= 120 && !/[\x00-\x1f]/.test(clItem.label), "untrusted label sanitized to capped plain text");
}

async function testLayerNext() {
  const k = await bootNode("next-test");
  const ix = LT.Matter._state(k).ix;
  const friend = pubOf(21);
  const stranger = pubOf(22);
  await k.call("people.link", ["ally@x", friend, "friend"]);
  const now = Date.now();

  // 1. Relevance-weighted Information Gain:
  //    - `skew` puts 95% in one bucket, 5% in another (low IG)
  //    - `noisy` has 100 unique senders (huge cardinality -> poor visible IG at limit=7)
  //    - `side` splits into 4 balanced buckets (high visible IG!)
  await k.call("layer.set", {
    path: ["ig"],
    body: {
      v: "eus.layer/1", label: "IG Arena",
      facets: [
        { id: "skew", label: "Skewed", levels: [{ by: { seg: 0 } }] },
        { id: "noisy", label: "Who", levels: [{ by: { from: true } }] },
        { id: "side", label: "Side", levels: [{ by: { kind: true } }] },
      ],
    },
  });
  const KINDS4 = ["ig.north", "ig.south", "ig.east", "ig.west"];
  for (let i = 0; i < 100; i++) {
    ix.add({
      at: ["ig", i < 95 ? "bulk" : "tiny"],
      id: "ig" + i,
      kind: KINDS4[i % 4],
      actSig: "ok", group: "",
      fromPub: pubOf(1000 + i), // 100 unique senders
      ts: now, due: 0, weight: 1, state: 0,
    });
  }
  const n1 = await k.call("layer.next", { ref: "/ig" });
  ok(n1.facet === "side" && n1.choices.length === 4 && n1.rest === 0 && n1.exact === true, `IG picks balanced 4-way 'side' over skewed & 100-way 'who' (got facet=${n1.facet}, choices=${n1.choices.length})`);
  const shareSum = n1.choices.reduce((a, c) => a + c.share, 0);
  ok(Math.abs(shareSum - 1) < 1e-6 && n1.choices.every((c) => c.n === 25 && Math.abs(c.share - 0.25) < 1e-6), `shares sum to 1 (sum=${shareSum})`);

  // 2. Never repeat a facet already chosen in ref!
  const n2 = await k.call("layer.next", { ref: n1.choices[0].ref });
  ok(n2.facet !== "side" && !n2.choices.some((c) => c.ref.includes("~side=~side=")), `never repeats 'side' already chosen in ref (got facet=${n2.facet})`);
  // Check ref compatibility with layer.tree, matter.view, round.list!
  const tr1 = await k.call("layer.tree", { ref: n1.choices[0].ref });
  const mv1 = await k.call("matter.view", { ref: n1.choices[0].ref });
  const rl1 = await k.call("round.list", { ref: n1.choices[0].ref });
  ok(tr1.total === 25 && mv1.total === 25 && Array.isArray(rl1), "layer.next choice.ref works with layer.tree, matter.view, round.list");

  // 3. Relevance weighting: facet that splits MY circle+late items beats facet that only splits stranger items!
  await k.call("layer.set", {
    path: ["rel"],
    body: {
      v: "eus.layer/1", label: "Relevance Test",
      facets: [
        { id: "strangerSplit", label: "Region", levels: [{ by: { seg: 0 } }] },
        { id: "mySplit", label: "Topic", levels: [{ by: { kind: true } }] },
      ],
    },
  });
  // 80 stranger items split 40/40 by seg, ALL same kind "rel.noise"
  for (let i = 0; i < 80; i++) {
    ix.add({ at: ["rel", i < 40 ? "rA" : "rB"], id: "rs" + i, kind: "rel.noise", actSig: "ok", group: "", fromPub: stranger, ts: now, due: 0, weight: 0, state: 0 });
  }
  // 20 friend+late items ALL in seg "rA", split 5/5/5/5 by kind!
  const MYK = ["rel.m1", "rel.m2", "rel.m3", "rel.m4"];
  for (let i = 0; i < 20; i++) {
    ix.add({ at: ["rel", "rA"], id: "rf" + i, kind: MYK[i % 4], actSig: "ok", group: "", fromPub: friend, ts: now, due: now - 5000, weight: 3, state: 0 });
  }
  const nRel = await k.call("layer.next", { ref: "/rel" });
  ok(nRel.facet === "mySplit", `relevance-weighted IG prefers splitting my circle+late items ('mySplit') over stranger noise ('strangerSplit') (got ${nRel.facet})`);

  // 4. Skip corridors with a single child (deep corridor /corr/only1/only2/only3 -> 4 kids)
  for (const leaf of ["a", "b", "c", "d"]) {
    ix.add({ at: ["corr", "only1", "only2", "only3", leaf], id: "cr-" + leaf, kind: "cr.k", actSig: "ok", group: "", fromPub: friend, ts: now, due: 0, weight: 1, state: 0 });
  }
  const nCorr = await k.call("layer.next", { ref: "/corr" });
  ok(nCorr.ref === "/corr/only1/only2/only3" && nCorr.choices.length === 4, `skips single-child corridor to /corr/only1/only2/only3 (got ref=${nCorr.ref}, choices=${nCorr.choices.length})`);

  // 5. Default limit = 7, `rest` count, and continuation via `after`
  for (let i = 0; i < 18; i++) {
    ix.add({ at: ["many", "m" + String(i).padStart(2, "0")], id: "mn" + i, kind: "mn.k", actSig: "ok", group: "", fromPub: friend, ts: now, due: 0, weight: 1, state: 0 });
  }
  const m1 = await k.call("layer.next", { ref: "/many" }); // default limit=7
  ok(m1.choices.length === 7 && m1.rest === 11 && !!m1.next && m1.exact === true, `default limit=7, rest=11 (got len=${m1.choices.length}, rest=${m1.rest})`);
  const m2 = await k.call("layer.next", { ref: "/many", after: m1.next });
  ok(m2.choices.length === 7 && m2.rest === 4 && !!m2.next, `continue page 2: len=7, rest=4 (got len=${m2.choices.length}, rest=${m2.rest})`);
  const m3 = await k.call("layer.next", { ref: "/many", after: m2.next });
  ok(m3.choices.length === 4 && m3.rest === 0 && m3.next === null, `continue page 3: len=4, rest=0, next=null (got len=${m3.choices.length}, rest=${m3.rest})`);
  const allRefs = new Set([...m1.choices, ...m2.choices, ...m3.choices].map((c) => c.ref));
  ok(allRefs.size === 18, `all 18 choices covered with zero duplicates (got ${allRefs.size})`);

  // 6. Round lens in layer.next
  await k.call("round.open", { at: ["rt", "alpha"], title: "Alpha Round", rule: { pass: "half" } });
  await k.call("round.open", { at: ["rt", "beta"], title: "Beta Round", rule: { pass: "half" } });
  await k.call("round.open", { at: ["rt", "gamma"], title: "Gamma Round", rule: { pass: "half" } });
  const nRound = await k.call("layer.next", { ref: "/rt", lens: "round" });
  ok(nRound.facet === "path" && nRound.choices.length === 3 && nRound.rest === 0, `layer.next({lens:'round'}) splits 3 round realms (got ${nRound.choices.length})`);

  // 7. Single-child `part` corridor skipped to inner object's own facets!
  await k.call("layer.set", {
    path: ["pcorr"],
    body: { v: "eus.layer/1", label: "Outer", facets: [{ id: "parts", label: "Parts", levels: [{ by: { part: true } }] }], parts: [{ ref: "/pdest" }] },
  });
  await k.call("layer.set", {
    path: ["pdest"],
    body: { v: "eus.layer/1", label: "Inner", facets: [{ id: "kind", label: "Kind", levels: [{ by: { kind: true } }] }] },
  });
  ix.add({ at: ["pdest"], id: "pd1", kind: "pd.a", actSig: "ok", group: "", fromPub: friend, ts: now, due: 0, weight: 1, state: 0 });
  ix.add({ at: ["pdest"], id: "pd2", kind: "pd.b", actSig: "ok", group: "", fromPub: friend, ts: now, due: 0, weight: 1, state: 0 });
  const nPartCorr = await k.call("layer.next", { ref: "/pcorr" });
  ok(nPartCorr.facet === "kind" && nPartCorr.choices.length === 2, `skips single-child part corridor into /pdest's kind facet (got facet=${nPartCorr.facet}, choices=${nPartCorr.choices.length})`);

  // 8. 3-step narrowing chain never repeats any facet
  const seenFacets = new Set();
  let curRef = "/ig";
  let repeated = false;
  for (let step = 0; step < 3; step++) {
    const q = await k.call("layer.next", { ref: curRef });
    if (!q.facet || !q.choices.length) break;
    if (seenFacets.has(q.facet)) { repeated = true; break; }
    seenFacets.add(q.facet);
    curRef = q.choices[0].ref;
  }
  ok(!repeated && seenFacets.size >= 2, `3-step narrowing chain never repeats any facet (facets=[${[...seenFacets].join(",")}])`);

  // 9. Fact budget (> 2000 uncached matters -> exact: false)
  await k.call("layer.set", {
    path: ["nfb"],
    body: { v: "eus.layer/1", label: "FactBudget", facets: [{ id: "s", label: "Side", levels: [{ by: { fact: "side" } }] }] },
  });
  for (let i = 0; i < 2500; i++) {
    ix.add({ at: ["nfb"], id: "nfb" + i, kind: "nfb.k", actSig: "ok", group: "", fromPub: friend, ts: now, due: 0, weight: 1, state: 0, skipPathMap: true });
  }
  const nFB = await k.call("layer.next", { ref: "/nfb" });
  ok(nFB.exact === false, `layer.next sets exact:false when fact read budget exceeded (got exact=${nFB.exact})`);
}

async function testIncrementalUpdates() {
  const k = await bootNode("find-incr");
  const ix = LT.Matter._state(k).ix;
  const now = Date.now();
  ix.add({ at: ["inc", "old"], id: "o1", kind: "inc.k", actSig: "ok", group: "", fromPub: pubOf(1), ts: now, due: 0, weight: 1, state: 0 });
  const r0 = await k.call("layer.find", { q: "fresh" });
  ok(r0.items.length === 0, "before incremental add, 'fresh' has 0 hits");

  // Incremental matter add
  ix.add({ at: ["inc", "fresh"], id: "n1", kind: "inc.k", actSig: "ok", group: "", fromPub: pubOf(1), ts: now, due: 0, weight: 1, state: 0 });
  const r1 = await k.call("layer.find", { q: "fresh" });
  ok(r1.items.length === 1 && r1.items[0].ref === "/inc/fresh", "incremental matter add immediately searchable");

  // Incremental layer.set -> layer.mine -> layer.mine(null)
  await k.call("layer.set", { path: ["inc", "fresh"], body: { v: "eus.layer/1", label: "Public Fresh", facets: [{ id: "path", label: "Path", levels: [] }] } });
  ok((await k.call("layer.find", { q: "Public Fresh" })).items.some((x) => x.ref === "/inc/fresh"), "incremental layer.set updates label index");

  await k.call("layer.mine", { path: ["inc", "fresh"], body: { v: "eus.layer/1", label: "Secret Personal", facets: [{ id: "path", label: "Path", levels: [] }] } });
  ok((await k.call("layer.find", { q: "Secret Personal" })).items.some((x) => x.ref === "/inc/fresh"), "incremental layer.mine updates label index");
  ok(!(await k.call("layer.find", { q: "Public Fresh" })).items.some((x) => x.ref === "/inc/fresh"), "overridden public label removed from index when personal division active");

  await k.call("layer.mine", { path: ["inc", "fresh"], body: null });
  ok((await k.call("layer.find", { q: "Public Fresh" })).items.some((x) => x.ref === "/inc/fresh"), "removing personal division restores public label in index");
  ok(!(await k.call("layer.find", { q: "Secret Personal" })).items.some((x) => x.ref === "/inc/fresh"), "removed personal label no longer matches");

  // Incremental round open
  await k.call("round.open", { at: ["inc", "summit"], title: "Summit Vote", rule: { pass: "half" } });
  ok((await k.call("layer.find", { q: "Summit Vote" })).items.some((x) => x.ref === "/inc/summit"), "incremental round.open immediately searchable");
}

async function testScale100kRealms1MMatters() {
  const k = await bootNode("scale-100k-1m");
  const ix = LT.Matter._state(k).ix;
  ix.sourceBudget = 2e6;
  ix.realmBudget = 2e6;

  // Build 100,000 distinct leaf realms across 5 tops x 10 mids x 2,000 leaves = 100,000 realms (+ 55 parent realms)
  // and 1,000,000 matters!
  const TOPS = ["historymap", "city", "work", "home", "commons"];
  const MIDS = ["harbour", "north", "south", "east", "west", "central", "valley", "ridge", "island", "port"];
  const LEAVES = 2000; // 5 * 10 * 2000 = 100,000 leaf realms!
  const KINDS = ["g.move", "g.rule", "g.build", "c.road", "c.water", "h.door", "h.bot", "w.leave"];
  const PUBS = Array.from({ length: 64 }, (_, i) => pubOf(7000 + i));
  await k.call("people.link", ["ally0@x", PUBS[0], "friend"]);
  await k.call("people.link", ["ally1@x", PUBS[1], "friend"]);

  const realms = new Array(TOPS.length * MIDS.length * LEAVES);
  let ri = 0;
  for (let t = 0; t < TOPS.length; t++) {
    for (let m = 0; m < MIDS.length; m++) {
      for (let l = 0; l < LEAVES; l++) {
        realms[ri++] = [TOPS[t], MIDS[m], l === 777 && m === 0 && t === 0 ? "toll" : "z" + l];
      }
    }
  }
  const R = realms.length; // 100,000
  const N = 1000000;
  const now = Date.now();
  const tIng0 = nowPerf();
  for (let i = 0; i < N; i++) {
    const r = i % R;
    ix.add({
      at: realms[r], id: "m" + i, kind: KINDS[i & 7], actSig: "ok", group: "",
      fromPub: PUBS[i & 63], ts: now - (i % 100000), due: (i % 97 === 0) ? now - 1000 : 0,
      weight: i & 3, state: (i % 53 === 0) ? 1 : 0, skipPathMap: true,
    });
  }
  const ingestMs = nowPerf() - tIng0;

  // Declare multi-facet .layer on /historymap (200k matters, 20k realms) + CJK labels on /historymap/harbour/toll
  await k.call("layer.set", {
    path: ["historymap"],
    body: {
      v: "eus.layer/1",
      label: { en: "HistoryMap", "zh-tw": "歷史地圖" },
      facets: [
        { id: "region", label: "Region", levels: [{ by: { seg: 0 } }] },
        { id: "zone", label: "Zone", levels: [{ by: { seg: 1 } }] },
        { id: "kind", label: "Kind", levels: [{ by: { kind: true } }] },
      ],
    },
  });
  await k.call("layer.set", {
    path: ["historymap", "harbour"],
    body: { v: "eus.layer/1", label: { en: "Harbour", "zh-tw": "海港" }, facets: [{ id: "path", label: "Path", levels: [{ by: { seg: 0 } }] }] },
  });
  await k.call("layer.set", {
    path: ["historymap", "harbour", "toll"],
    body: { v: "eus.layer/1", label: { en: "Harbour Toll", "zh-tw": "收費站" }, facets: [{ id: "kind", label: "Kind", levels: [{ by: { kind: true } }] }] },
  });

  if (globalThis.gc) globalThis.gc();
  const memBefore = process.memoryUsage().heapUsed;

  // Measure event-loop responsiveness (max slice block) during cold build!
  let ticks = 0, maxGap = 0, lastTick = nowPerf();
  const ticker = setInterval(() => {
    const t = nowPerf();
    const g = t - lastTick;
    if (g > maxGap) maxGap = g;
    lastTick = t;
    ticks++;
  }, 5);

  // Cold build (first find triggers time-sliced index build over 100k realms / 1M matters)
  const tCold0 = nowPerf();
  const coldRes = await k.call("layer.find", { q: "harbour toll" });
  const coldFindMs = nowPerf() - tCold0;
  clearInterval(ticker);
  const memAfter = process.memoryUsage().heapUsed;
  const memDeltaMB = (memAfter - memBefore) / (1024 * 1024);

  ok(coldRes.items.length >= 1 && coldRes.items[0].ref === "/historymap/harbour/toll", `100k/1M cold find 'harbour toll' -> /historymap/harbour/toll (got ${coldRes.items[0] && coldRes.items[0].ref})`);
  ok(ticks >= 2, `cold build yields to event loop via time-slicing (ticks=${ticks}, maxGap=${maxGap.toFixed(1)}ms)`);

  // Warm layer.find benchmarks (target < 30 ms!)
  const tF1 = nowPerf();
  const w1 = await k.call("layer.find", { q: "harbour toll" });
  const findCrossMs = nowPerf() - tF1;

  const tF2 = nowPerf();
  const w2 = await k.call("layer.find", { q: "海港收費" });
  const findCjkMs = nowPerf() - tF2;

  // Make /city/north/z1999 concern me equally (late + circle) so `from` proximity picks it #1
  ix.add({ at: ["city", "north", "z1999"], id: "m-cn-hot", kind: "g.move", actSig: "ok", group: "", fromPub: PUBS[0], ts: now, due: now - 1000, weight: 3, state: 0 });
  const tF3 = nowPerf();
  const w3 = await k.call("layer.find", { q: "z1999", from: "/city/north" });
  const findDeepFromMs = nowPerf() - tF3;

  const tF4 = nowPerf();
  const w4 = await k.call("layer.find", { q: "" });
  const findEmptyColdTopMs = nowPerf() - tF4;

  const tF5 = nowPerf();
  const w5 = await k.call("layer.find", { q: "" });
  const findEmptyWarmMs = nowPerf() - tF5;

  const tF6 = nowPerf();
  const w6 = await k.call("layer.find", { q: "g.build" });
  const findKindMs = nowPerf() - tF6;

  // Cold & Warm layer.next benchmarks at 100k realms / 1M matters (target < 30 ms after warm-up!)
  const tN0 = nowPerf();
  const nRootCold = await k.call("layer.next", { ref: "" });
  const nextRootColdMs = nowPerf() - tN0;

  const tN1 = nowPerf();
  const nRootWarm = await k.call("layer.next", { ref: "" });
  const nextRootWarmMs = nowPerf() - tN1;

  const tN2 = nowPerf();
  const nHmCold = await k.call("layer.next", { ref: "/historymap" });
  const nextHmColdMs = nowPerf() - tN2;

  const tN3 = nowPerf();
  const nHmWarm = await k.call("layer.next", { ref: "/historymap" });
  const nextHmWarmMs = nowPerf() - tN3;

  const tN4 = nowPerf();
  const nMidCold = await k.call("layer.next", { ref: "/historymap/harbour" }); // 2,000 direct children!
  const nextMidColdMs = nowPerf() - tN4;

  const tN5 = nowPerf();
  const nMidWarm = await k.call("layer.next", { ref: "/historymap/harbour" });
  const nextMidWarmMs = nowPerf() - tN5;

  // Incremental update on top of 100k realms / 1M matters
  const tInc0 = nowPerf();
  ix.add({ at: ["historymap", "harbour", "newgate"], id: "m-new", kind: "g.move", actSig: "ok", group: "", fromPub: PUBS[0], ts: now, due: now - 1000, weight: 3, state: 0 });
  const incRes = await k.call("layer.find", { q: "harbour newgate" });
  const incFindMs = nowPerf() - tInc0;

  console.log(`scale100k/1M: realms=${R} matters=${N} ingest=${ingestMs.toFixed(0)}ms coldBuildFind=${coldFindMs.toFixed(1)}ms memDelta=${memDeltaMB.toFixed(1)}MB`);
  console.log(`  find warm: cross=${findCrossMs.toFixed(2)}ms cjk=${findCjkMs.toFixed(2)}ms deepFrom=${findDeepFromMs.toFixed(2)}ms kind=${findKindMs.toFixed(2)}ms empty1st=${findEmptyColdTopMs.toFixed(2)}ms emptyWarm=${findEmptyWarmMs.toFixed(2)}ms incr=${incFindMs.toFixed(2)}ms`);
  console.log(`  next: root(cold=${nextRootColdMs.toFixed(2)}ms warm=${nextRootWarmMs.toFixed(2)}ms) historymap(cold=${nextHmColdMs.toFixed(2)}ms warm=${nextHmWarmMs.toFixed(2)}ms) mid2k(cold=${nextMidColdMs.toFixed(2)}ms warm=${nextMidWarmMs.toFixed(2)}ms)`);

  ok(w1.items[0] && w1.items[0].ref === "/historymap/harbour/toll" && findCrossMs < 30, `warm find 'harbour toll' < 30ms (${findCrossMs.toFixed(2)}ms)`);
  ok(w2.items[0] && w2.items[0].ref === "/historymap/harbour/toll" && findCjkMs < 30, `warm find CJK '海港收費' < 30ms (${findCjkMs.toFixed(2)}ms)`);
  ok(w3.items[0] && w3.items[0].ref === "/city/north/z1999" && findDeepFromMs < 30, `warm find 'z1999' from '/city/north' < 30ms (${findDeepFromMs.toFixed(2)}ms)`);
  ok(w5.items.length > 0 && findEmptyWarmMs < 30, `warm find empty q < 30ms (${findEmptyWarmMs.toFixed(2)}ms)`);
  ok(w6.items.length > 0 && findKindMs < 30, `warm find kind 'g.build' < 30ms (${findKindMs.toFixed(2)}ms)`);
  ok(incRes.items[0] && incRes.items[0].ref === "/historymap/harbour/newgate" && incFindMs < 30, `incremental add + find < 30ms (${incFindMs.toFixed(2)}ms)`);

  ok(nRootWarm.choices.length > 0 && nextRootWarmMs < 30, `warm next root < 30ms (${nextRootWarmMs.toFixed(2)}ms)`);
  ok(nHmWarm.choices.length === 7 && nHmWarm.rest > 0 && nextHmWarmMs < 30, `warm next /historymap (multi-facet 200k) < 30ms (${nextHmWarmMs.toFixed(2)}ms, facet=${nHmWarm.facet}, rest=${nHmWarm.rest})`);
  ok(nMidWarm.choices.length === 7 && nMidWarm.rest === 1993 && nextMidWarmMs < 30, `warm next /historymap/harbour (2k kids) < 30ms (${nextMidWarmMs.toFixed(2)}ms, rest=${nMidWarm.rest})`);
}

async function main() {
  await testDocsRegistration();
  await testDeepFindFeatures();
  await testRankingSecuritySpamAndClaimed();
  await testLayerNext();
  await testIncrementalUpdates();
  await testScale100kRealms1MMatters();
  console.log(`\nlayer-find: ${pass} passed, ${fail} failed`);
  console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
