// node test/map.mjs — Comprehensive tests for /hub/map (map@1.1):
//   1. 1,000,000 names speed (< 4 ms per view change, <= 60 labels drawn, zero per-frame reads)
//   2. Stranger flood immunity (costs nothing, shows nothing)
//   3. Ordinary EUS consensus: competing names (strongest wins, alternative 1 press away), seed override, overlay layer
//   4. Zero-permission reads vs suggest always asking (refused without confirm or write permission)
//   5. Shared module door (kernel.module('map', { v: 1 })) + core/place.js integration
//   6. Plain Earth purity + AD33 required map@1.1 manifest check
import { readFileSync, existsSync, readdirSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { TileIndex, tileOf, MAX_DRAW_LABELS } from "../hub/map/tiles.mjs";
import { NamesStore, buildSeedEntries, NAMES_ROOT } from "../hub/map/names.mjs";
import { plainWeatherAt } from "../hub/map/weather.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const gameRoot = join(root, "..");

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
  "core/ui.js", "core/camera.js", "core/sign.js", "core/qr.js",
  "core/gate.js", "core/sandbox.js", "core/parts.js", "core/mi.js", "core/topic.js", "core/activity.js",
  "core/pkg.js", "core/github.js", "core/trend.js", "core/market.js", "core/key.js", "core/rule.js",
  "core/pact.js", "core/lock.js", "core/bond.js", "vendor/noble-secp256k1-keccak.js", "core/outer.js",
  "core/wallet.js", "core/matter.js", "core/round.js", "core/about.js", "core/social.js",
  "core/devices.js", "core/mapkit.js", "core/place.js",
  "net/p2p.js", "net/greet.js", "net/live.js", "net/port.js", "kernel.js",
];
for (const f of CORE_FILES) (0, eval)(readFileSync(join(root, f), "utf8"));
const { LT } = globalThis;
LT.SOURCES["hub/map.js"] = readFileSync(join(root, "hub/map.js"), "utf8");
// Provide local file reader for .pkg/* in Node tests (same as HTTP fetch in browser)
LT.fetchLocal = async (rel) => {
  const full = join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : null;
};

let pass = 0, fail = 0;
const ok = (c, n, info = "") => {
  if (c) { pass++; console.log("ok  ", n, info ? `[${info}]` : ""); }
  else { fail++; console.error("FAIL:", n, info ? `[${info}]` : ""); }
};

async function bootNode(name) {
  const id = await LT.deriveIdentity([name, name + "-2", name + "-3"], name + "@x");
  const k = await LT.Kernel.boot(id);
  k.port.stop();
  try { k.p2p.signal.close(); } catch {}
  clearInterval(k._gcTimer);
  k.reach = async () => null;
  return k;
}

// ---- 1. 1,000,000 NAMES SPEED BENCHMARK (< 4 ms per view change, <= 60 drawn) ---------------
{
  const idx = new TileIndex();
  const tBuild0 = performance.now();
  // Deterministic LCG distributing 1,000,000 names across ranks 0..4 worldwide
  let s = 1337;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 1000000; i++) {
    const r = i < 200 ? 0 : i < 3000 ? 1 : i < 30000 ? 2 : i < 200000 ? 3 : 4;
    const lng = rnd() * 360 - 180;
    const lat = rnd() * 160 - 80;
    idx.put({
      id: "n" + i,
      layer: "today",
      kind: r <= 1 ? "city" : r === 2 ? "town" : "place",
      rank: r,
      lng,
      lat,
      name: { en: "Place " + i },
      standing: i % 7,
      source: "signed",
    });
  }
  const buildMs = +(performance.now() - tBuild0).toFixed(1);
  ok(idx.size >= 900000, "indexed ~1,000,000 names into rank-tiled grid", `size=${idx.size}, build=${buildMs}ms`);

  // Run 50 view queries across space (z=2), region (z=6), city (z=10), street (z=14)
  const views = [
    { bounds: { south: -60, north: 60, west: -120, east: 120 }, zoom: 2 },
    { bounds: { south: 15, north: 45, west: 100, east: 145 }, zoom: 5 },
    { bounds: { south: 34, north: 37, west: 138, east: 141 }, zoom: 9 },
    { bounds: { south: 22.1, north: 22.5, west: 114.0, east: 114.4 }, zoom: 12 },
    { bounds: { south: 48.8, north: 48.95, west: 2.25, east: 2.45 }, zoom: 14 },
  ];
  const times = [];
  let maxItems = 0;
  for (let i = 0; i < 50; i++) {
    const v = views[i % views.length];
    const r = idx.query({ bounds: v.bounds, zoom: v.zoom, layer: "today", limit: MAX_DRAW_LABELS });
    times.push(r.ms);
    if (r.items.length > maxItems) maxItems = r.items.length;
  }
  times.sort((a, b) => a - b);
  const p50 = times[Math.floor(times.length * 0.5)];
  const p95 = times[Math.floor(times.length * 0.95)];
  const maxMs = times[times.length - 1];
  ok(p95 < 4.0 && maxMs < 8.0, "1M names view change stays < 4 ms (p95)", `p50=${p50}ms, p95=${p95}ms, max=${maxMs}ms`);
  ok(maxItems <= MAX_DRAW_LABELS && maxItems > 0, "hard cap <= 60 labels drawn per view", `maxItems=${maxItems}`);
}

// ---- 2. SEED (Natural Earth Public Domain) + CONSENSUS + STRANGER FLOOD + OVERLAY ----------
const alice = await bootNode("map-alice");
const bob = await bootNode("map-bob");
const carol = await bootNode("map-carol");
const stranger = await bootNode("map-stranger");

await alice.call("people.link", [bob.id.traceid, bob.id.pubHex, "friend"]);
await bob.call("people.link", [alice.id.traceid, alice.id.pubHex, "friend"]);
await alice.call("people.link", [carol.id.traceid, carol.id.pubHex, "friend"]);
await carol.call("people.link", [alice.id.traceid, alice.id.pubHex, "friend"]);
// Stranger is NOT linked by Alice!

const citiesRaw = JSON.parse(readFileSync(join(root, "hub/map/pkg/cities.json"), "utf8"));
const storeA = new NamesStore(alice);
const seedCount = storeA.loadSeed(citiesRaw);
ok(seedCount >= 1400, "Natural Earth seed loads cities + countries + oceans + continents for 'today'", `count=${seedCount}`);
const tokyoHits = storeA.geocode("Tokyo");
ok(tokyoHits.length >= 1 && tokyoHits[0].label === "Tokyo" && Math.abs(tokyoHits[0].lat - 35.68) < 0.2,
  "multilingual geocode finds seeded Tokyo", `lat=${tokyoHits[0]?.lat}`);

// Per-language seed pack + search in both Chinese & Latin + per-language community override!
const zhTwMap = JSON.parse(readFileSync(join(root, "hub/map/pkg/lang/zh-tw.json"), "utf8"));
const appliedZh = storeA.applySeedLanguage("zh-tw", zhTwMap);
ok(appliedZh >= 1000, "lazy zh-tw language pack loads localized place names", `applied=${appliedZh}`);
const gzZh = storeA.geocode({ q: "廣州", lang: "zh-tw" });
const gzEn = storeA.geocode({ q: "Guangzhou", lang: "zh-tw" });
const cairoZh = storeA.geocode({ q: "開羅", lang: "zh-tw" });
const africaZh = storeA.geocode({ q: "非洲", lang: "zh-tw" });
ok(gzZh.length >= 1 && gzEn.length >= 1 && cairoZh.length >= 1 && africaZh.length >= 1,
  "search finds places by localized zh-tw AND Latin names (cities + continents)",
  `gz=${gzZh[0]?.label}, cairo=${cairoZh[0]?.label}, africa=${africaZh[0]?.label}`);

// Per-language community override: signing ONLY zh-tw on a seeded city MUST NOT replace what an English reader sees!
alice._mapConfirmSuggest = async () => true;
const gzId = gzEn[0].id;
const sGzZh = await storeA.suggest({
  id: gzId, kind: "city", at: { lng: gzEn[0].lng, lat: gzEn[0].lat },
  name: { "zh-tw": "羊城" }, rank: gzEn[0].rank, layer: "today",
});
const gzForZh = storeA.queryNames({ bounds: { south: 20, north: 26, west: 110, east: 117 }, zoom: 5, lang: "zh-tw" }).items.find((x) => x.id === gzId);
const gzForEn = storeA.queryNames({ bounds: { south: 20, north: 26, west: 110, east: 117 }, zoom: 5, lang: "en" }).items.find((x) => x.id === gzId);
ok(sGzZh.ok && gzForZh && gzForZh.label === "羊城" && gzForEn && gzForEn.label === "Guangzhou",
  "per-language override: signing zh-tw ('羊城') preserves English ('Guangzhou')", `zh=${gzForZh?.label}, en=${gzForEn?.label}`);

// Stranger flood: write 500 claims from untrusted stranger into Alice's ledger
const floodT0 = performance.now();
for (let i = 0; i < 500; i++) {
  const tk = tileOf(114.17, 22.3, 3);
  const segs = [...NAMES_ROOT, tk, "spam-" + i];
  const rec = { v: 1, kind: "place", at: { lng: 114.17, lat: 22.3 }, name: { en: "SPAM BUY NOW " + i }, rank: 0, layer: "today" };
  const c = await stranger.db.writeJSON(segs, rec);
  await alice.blobs.put(await stranger.blobs.get(c.hash));
  await alice.ledger.merge(Object.assign({ path: segs.join("\n") }, c));
}
const syncedAfterFlood = await storeA.syncRoot();
const floodMs = +(performance.now() - floodT0).toFixed(1);
const spamSearch = storeA.geocode("SPAM BUY NOW");
ok(syncedAfterFlood === 1 && spamSearch.length === 0,
  "stranger flood (500 claims) costs nothing and shows nothing (only Alice's 1 own signed name loaded)", `loaded=${syncedAfterFlood}, hits=${spamSearch.length}, ms=${floodMs}`);

// Suggest refused without confirmation (never silent!)
{
  alice._mapConfirmSuggest = async () => false;
  const refused = await storeA.suggest({ kind: "landmark", at: { lng: 114.17, lat: 22.3 }, name: { en: "Victoria Peak", "zh-tw": "太平山頂" } });
  ok(refused.ok === false && refused.why === "Cancelled", "suggest() refused when system confirm declined");
}

// Suggest succeeds when confirmed, and signed name overrides seed!
alice._mapConfirmSuggest = async () => true;
bob._mapConfirmSuggest = async () => true;
carol._mapConfirmSuggest = async () => true;

const sPeak = await storeA.suggest({
  id: "victoria-peak",
  kind: "landmark",
  at: { lng: 114.149, lat: 22.275 },
  name: { en: "Victoria Peak", "zh-tw": "太平山頂", ja: "ビクトリア・ピーク" },
  rank: 2,
  layer: "today",
});
ok(sPeak.ok && sPeak.path.join("/") === `hub/map/names/${tileOf(114.149, 22.275, 2)}/victoria-peak`,
  "suggest() writes signed name to /hub/map/names/<tile>/<id>", sPeak.path.join("/"));
ok(storeA.geocode("太平山頂").length === 1 && storeA.geocode("ビクトリア").length === 1,
  "multilingual geocode finds signed place in zh-tw and ja");

// Competing names: Bob & Carol sign an alternative name for the SAME path -> strongest wins, other 1 press away!
{
  const segs = sPeak.path;
  const altRec = { v: 1, kind: "landmark", at: { lng: 114.149, lat: 22.275 }, name: { en: "Mount Austin", "zh-tw": "扯旗山" }, rank: 2, layer: "today" };
  const cBob = await bob.db.writeJSON(segs, altRec);
  await alice.blobs.put(await bob.blobs.get(cBob.hash));
  await alice.ledger.merge(Object.assign({ path: segs.join("\n") }, cBob));

  // 1 (Alice, mine) vs 1 (Bob) -> Alice wins on tie-break, Bob's name is in alternatives (1 press away!)
  const detTie = await storeA.getName({ path: segs });
  ok(detTie && detTie.record.name.en === "Victoria Peak" && detTie.alternatives.length === 1 && detTie.alternatives[0].record.name.en === "Mount Austin",
    "competing 1v1 names: my strongest shown, alternative 1 press away");

  // Carol also signs "Mount Austin" -> 2 trusted votes vs 1 -> "Mount Austin" wins automatically via ordinary trust.best!
  const cCarol = await carol.db.writeJSON(segs, altRec);
  await alice.blobs.put(await carol.blobs.get(cCarol.hash));
  await alice.ledger.merge(Object.assign({ path: segs.join("\n") }, cCarol));
  await storeA.syncRoot();
  const detMajority = await storeA.getName({ path: segs });
  ok(detMajority && detMajority.record.name.en === "Mount Austin" && detMajority.alternatives.length === 1 && detMajority.alternatives[0].record.name.en === "Victoria Peak",
    "2 trusted votes outweigh 1 via ordinary EUS consensus (no new voting)");
}

// Overlay layer owned by another app under its own path (/hub/custom-world/names/<tile>/<id>)
{
  const ovRoot = ["hub", "custom-world", "names"];
  const ovTile = tileOf(12.5, 41.9, 1);
  const ovPath = [...ovRoot, ovTile, "roma-antiqua"];
  await alice.db.writeJSON(ovPath, { v: 1, kind: "city", at: { lng: 12.5, lat: 41.9 }, name: { en: "Roma", la: "Roma" }, rank: 1, layer: "ancient" });
  await storeA.addLayer("ancient", ovRoot);
  const qOv = storeA.queryNames({ bounds: { south: 35, north: 48, west: 5, east: 20 }, zoom: 5, layers: ["today", "ancient"], limit: 60 });
  ok(qOv.items.some((x) => x.id === "roma-antiqua" && x.layer === "ancient"),
    "overlay layer under another app's own path overlays cleanly onto map");
}

// Plain Earth weather (no nuclear/game terms)
{
  const wx = plainWeatherAt(null, { lng: 114.17, lat: 22.3, alt: 50, atMs: Date.UTC(2027, 6, 15, 6, 0) });
  ok(typeof wx.tempC === "number" && typeof wx.humidity === "number" && typeof wx.windKmh === "number" && typeof wx.condition === "string",
    "plain Earth weather returns normal temp/humidity/wind/condition", JSON.stringify(wx));
}

// ---- 3. ZERO-PERMISSION READ vs WRITE-BLOCKED SUGGEST THROUGH REAL GATE ---------------------
{
  const zeroApp = { path: ["hub", "tiny-reader"], name: "TinyReader", key: "hub/tiny-reader" };
  await LT.Gate.setPolicy(alice, zeroApp.path, { write: "deny", net: "deny", bond: "deny", ties: "deny", social: "deny", key: "deny" });
  // Register /hub/map handler on alice for Node Parts dispatch
  LT.Parts.registerPathProvider(alice, ["hub", "map"], {
    names: (p) => storeA.queryNames(p || {}),
    geocode: (p) => storeA.geocode(p || {}),
    suggest: async (p) => {
      // Enforce write gate on caller before signing!
      await LT.Gate.exec(alice, zeroApp, "db.writeJSON", [["hub", "map", "names", "r3_0_0", "x"], {}]);
      return storeA.suggest(p);
    },
  });
  const h = await LT.Parts.makeHandle(alice, "map", { v: 1 }, zeroApp, []);
  ok(!h.fallback && h.provider === "/hub/map", "parts.resolve picks /hub/map as map@1.1 provider");
  const canRead = await h.call("geocode", { q: "Tokyo" });
  ok(Array.isArray(canRead) && canRead.length >= 1, "zero-permission app CAN read names & geocode");
  let writeBlocked = false;
  try { await h.call("suggest", { kind: "place", at: { lng: 0, lat: 0 }, name: { en: "Unauthorized" } }); }
  catch (e) { writeBlocked = e && e.name === "PermissionDenied"; }
  ok(writeBlocked, "zero-permission app is REFUSED on suggest() (PermissionDenied)");
  h.release();
}

// ---- 4. SHARED MODULE DOOR (kernel.module('map', { v: 1 })) + core/place.js INTEGRATION -----
{
  // Seed /hub/map onto alice's tree & test kernel.module("map", { v: 1 })
  await alice.db.write(["hub", "map"], LT.U.utf8(LT.SOURCES["hub/map.js"]), Object.assign({}, LT.appSeedMeta("map"), { builtin: LT.BOOT_ABI }));
  const mapMod = await alice.module("map", { v: 1 });
  ok(mapMod && mapMod.version === "1.1.0" && typeof mapMod.open === "function", "kernel.module('map', { v: 1 }) loads /hub/map as shared module");
  const eng = await mapMod.open({ kernel: alice });
  ok(!!eng.THREE && typeof eng.MapRig === "function" && typeof eng.mapHands === "function" && typeof eng.createGlobe === "function" && !!eng.names && !!eng.weather,
    "shared module exposes THREE, MapRig, mapHands, createGlobe, names, weather, earthData");

  // core/place.js integration: LT.Place.places(alice, Hong Kong) automatically gets community map names!
  const nearHK = await LT.Place.places(alice, { lat: 22.28, lng: 114.15 }, { km: 100 });
  ok(nearHK.some((p) => /Mount Austin|Hong Kong/i.test(p.name)),
    "core/place.js automatically surfaces map@1 community & seed names", nearHK.slice(0, 4).map((x) => x.name).join(", "));
}

// ---- 5. AD33 MANIFEST REQUIRES map@1.1 (NO BUNDLED MAP COPY) --------------------------------
{
  const eusJsonPath = join(gameRoot, "dist/release/eus.json");
  if (existsSync(eusJsonPath)) {
    const rel = JSON.parse(readFileSync(eusJsonPath, "utf8"));
    const reqMap = Array.isArray(rel.requires) && rel.requires.some((r) => r.role === "map" && r.v === 1 && (r.minor || 0) >= 1);
    const hasBundledMap = (rel.files || []).some((f) => /ad33-earth-view|contract-map-v1/i.test(f.path));
    ok(reqMap && !hasBundledMap, "AD33 release manifest requires map@1.1 and bundles ZERO fallback copy of map");
  }
}

// ---- 6. STRICT PURITY CHECK: NO file under hub/map matches /fallout|nuclear|radiation|contam|ad33|blast/i ----
{
  const FORBIDDEN = /fallout|nuclear|radiation|contam|ad33|blast/i;
  const bad = [];
  const checkFile = (full, rel) => {
    if (!/\.(?:js|mjs|json|css|html|svg|txt)$/i.test(rel)) return;
    const txt = readFileSync(full, "utf8");
    const m = FORBIDDEN.exec(txt);
    if (m) bad.push(`${rel}:${m[0]}`);
  };
  checkFile(join(root, "hub/map.js"), "hub/map.js");
  const walk = (dir, prefix) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      const rel = prefix + "/" + ent.name;
      if (ent.isDirectory()) walk(full, rel);
      else checkFile(full, rel);
    }
  };
  walk(join(root, "hub/map"), "hub/map");
  ok(bad.length === 0, "ZERO files under hub/map match /fallout|nuclear|radiation|contam|ad33|blast/i", bad.join(", "));
}

console.log(`\nmap.mjs: ${pass} passed, ${fail} failed`);
console.log(JSON.stringify({ ok: fail === 0, passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
